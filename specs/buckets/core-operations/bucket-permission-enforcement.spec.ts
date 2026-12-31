/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { findRunSteps, getLatestRunByName } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Bucket Permission Enforcement
 *
 * User story: docs/user-stories/as-developer/buckets/core-operations.md
 *   (US-BUCKETS-CORE-OPERATIONS-003)
 *
 * The endpoint and security-hardening criteria live in file-operations-and-security.spec.ts
 * (US-BUCKETS-CORE-OPERATIONS-001); this file holds the permission family.
 *
 * Validates per-bucket `permissions.upload` / `download` / `delete` enforcement
 * (DEC-072): who a declared permission admits, who it refuses and with which
 * status code (401 anonymous, 404 wrong-role, per S1 anti-enumeration), the
 * `admin` override, and what an UNDECLARED action still allows — the last being
 * the compatibility guarantee for every app that never wrote a `permissions`
 * block.
 *
 * PERM-016/-017 close that family off at the other end: the IMPLICIT `default`
 * bucket is a compatibility fallback, not a permission bypass, and it must not
 * confer a read or a delete that the app's own declared buckets reserve.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression test - ONE combined integration test covering every PERM step
 */

/**
 * A refusal must read as the unknown key's answer on every header a client
 * sees, not only on its body: the two headers that could tell them apart.
 */
const expectSameRefusalHeaders = (refused: APIResponse, unknown: APIResponse): void => {
  for (const header of ['content-type', 'cache-control']) {
    expect(refused.headers()[header]).toBe(unknown.headers()[header])
  }
}

/** One of Anna Keller's PDF receipts, named `name`. */
const annaReceipt = (name: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from(`%PDF-1.7 ${name}, Anna Keller`),
})

/**
 * A receipts app whose bucket states `rules` (YAML, indented under
 * `fileRules:`), and optionally is public.
 */
const receiptsConfig = (rules: readonly string[], options: { readonly public?: boolean } = {}) =>
  [
    'name: expense-claims',
    'auth: { strategies: [{ type: emailAndPassword }] }',
    'buckets:',
    '  - name: receipts',
    ...(options.public === true ? ['    public: true'] : []),
    '    permissions:',
    '      upload: authenticated',
    '      download: authenticated',
    '      fileRules:',
    ...rules.map((line) => `        ${line}`),
  ].join('\n')

/**
 * APP-BUCKETS-PERM-037, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions
 * it holds.
 */
const expectFileConditionsValidated = async (
  startServerWithSchema: (app: AppEncoded) => Promise<unknown>
): Promise<void> => {
  // GIVEN: a condition reading the file's size, one comparing a folder with
  // contains, a download condition on a public bucket, and one over the four
  // fields a stored file has
  const unknownField = await createTempConfigFile(
    receiptsConfig(['download:', '  when: { field: size, operator: eq, value: 18442 }']),
    'yaml'
  )
  const containsOperator = await createTempConfigFile(
    receiptsConfig(['download:', '  when: { field: folder, operator: contains, value: invoices }']),
    'yaml'
  )
  const publicDownload = await createTempConfigFile(
    receiptsConfig(
      ['download:', '  when: { field: uploadedBy, operator: eq, value: $currentUser.id }'],
      {
        public: true,
      }
    ),
    'yaml'
  )
  const accepted = await createTempConfigFile(
    receiptsConfig([
      'upload:',
      '  when:',
      '    logic: and',
      '    conditions:',
      '      - { field: folder, operator: eq, value: $currentUser.id }',
      '      - { field: mimeType, operator: in, value: [application/pdf, image/jpeg] }',
      'download:',
      '  when:',
      '    logic: or',
      '    conditions:',
      '      - { field: uploadedBy, operator: eq, value: $currentUser.id }',
      '      - { field: key, operator: eq, value: policies/expense-policy-2026.pdf }',
      '  exemptRoles: [member]',
      'delete:',
      '  when: { field: uploadedBy, operator: neq, value: $currentUser.email }',
    ]),
    'yaml'
  )
  try {
    // WHEN: each is validated
    const output = async (path: string) => {
      const run = await captureCliCommand('validate', [path])
      return { exitCode: run.exitCode, text: `${run.stdout}\n${run.stderr}` }
    }
    const size = await output(unknownField)
    const contains = await output(containsOperator)
    const publicBucket = await output(publicDownload)
    const fourFields = await output(accepted)

    // THEN: the unknown field is refused, naming it and the four a condition may read
    expect(size.exitCode).not.toBe(0)
    expect(size.text).toContain('names the field "size", which a stored file does not have')
    expect(size.text).toContain('uploadedBy, folder, key or mimeType')

    // AND: contains is refused, naming the field
    expect(contains.exitCode).not.toBe(0)
    expect(contains.text).toContain('compares folder with contains')

    // AND: the public bucket's download condition is refused, naming the bucket
    expect(publicBucket.exitCode).not.toBe(0)
    expect(publicBucket.text).toContain("Bucket 'receipts' is public")

    // AND: a condition over uploadedBy, folder, key and mimeType validates
    expect(fourFields.text).not.toContain('stored file does not have')
    expect(fourFields.exitCode).toBe(0)
  } finally {
    await cleanupTempConfigFile(unknownField)
    await cleanupTempConfigFile(containsOperator)
    await cleanupTempConfigFile(publicDownload)
    await cleanupTempConfigFile(accepted)
  }

  // WHEN: the app whose condition reads the size is booted
  // THEN: the boot is refused with the same sentence
  await expect(
    startServerWithSchema({
      name: 'expense-claims',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      buckets: [
        {
          name: 'receipts',
          permissions: {
            download: 'authenticated',
            fileRules: { download: { when: { field: 'size', operator: 'eq', value: 18_442 } } },
          },
        },
      ],
    })
  ).rejects.toThrow(/names the field "size", which a stored file does not have/)
}

/** The fixtures the folded file-condition guards need. */
interface GuardFixtures {
  readonly startServerWithSchema: (app: AppEncoded) => Promise<unknown>
  readonly request: APIRequestContext
  readonly createAuthenticatedMember: (data: {
    readonly email: string
    readonly password: string
    readonly name: string
  }) => Promise<unknown>
  readonly signIn: (data: { readonly email: string; readonly password: string }) => Promise<unknown>
  readonly signOut: () => Promise<unknown>
}

/**
 * APP-BUCKETS-PERM-035, shared by its @spec test and the regression: a bucket
 * declaring no condition is judged by its role lists alone.
 */
const expectNoConditionKeepsTodayBehaviour = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  signOut,
}: GuardFixtures): Promise<void> => {
  // GIVEN: the same expense-claims table, its receipts bucket declaring no condition
  await startServerWithSchema({
    name: 'expense-claims-no-condition',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      { name: 'receipts', permissions: { upload: 'authenticated', download: 'authenticated' } },
    ],
    tables: [
      {
        id: 1,
        name: 'claims',
        permissions: { read: 'authenticated', create: 'authenticated' },
        fields: [
          { id: 1, name: 'label', type: 'single-line-text' },
          { id: 2, name: 'receipt', type: 'single-attachment', bucket: 'receipts' },
        ],
      },
    ],
  })
  await createAuthenticatedMember({
    email: 'anna@claims.example',
    password: 'ClaimsPass123!',
    name: 'Anna Keller',
  })
  const upload = await request.post('/api/buckets/receipts/files', {
    multipart: {
      file: {
        name: '2026-11-hotel-nantes.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.7 hotel Nantes, 1 night, 112,00 EUR'),
      },
    },
  })
  expect(upload.status()).toBe(201)
  const { key } = await upload.json()
  const created = await request.post('/api/tables/claims/records', {
    data: { label: 'Hotel Nantes, trade fair', receipt: key },
  })
  expect(created.status()).toBe(201)

  // WHEN: Bruno, another member who may read the claim, reads it
  await signOut()
  await createAuthenticatedMember({
    email: 'bruno@claims.example',
    password: 'ClaimsPass123!',
    name: 'Bruno Vidal',
  })
  const records = await (await request.get('/api/tables/claims/records')).json()

  // THEN: the record's own read rule governs: he receives a working link
  const link = records.records[0].fields.receipt.signedUrl as string
  expect(link).toContain('token=')
  const fetched = await fetch(link)
  expect(fetched.status).toBe(200)
  expect(await fetched.text()).toBe('%PDF-1.7 hotel Nantes, 1 night, 112,00 EUR')

  // AND: the role list alone decides a direct download
  const direct = await request.get(`/api/buckets/receipts/files/${key}`)
  expect(direct.status()).toBe(200)
}

/**
 * APP-BUCKETS-PERM-036, shared by its @spec test and the regression: the
 * bucket a file belongs to is the only one whose condition reaches it.
 */
const expectHiddenFileConfinedToItsBucket = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  signIn,
  signOut,
}: GuardFixtures): Promise<void> => {
  // GIVEN: the receipts bucket narrowed to each uploader, beside a scratch
  // bucket where every member downloads and deletes anything
  const ownFiles = { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' } as const
  await startServerWithSchema({
    name: 'expense-claims-confinement',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'receipts',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          delete: 'authenticated',
          fileRules: { download: { when: ownFiles }, delete: { when: ownFiles } },
        },
      },
      {
        name: 'scratch',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          delete: 'authenticated',
        },
      },
    ],
  })
  await createAuthenticatedMember({
    email: 'anna@claims.example',
    password: 'ClaimsPass123!',
    name: 'Anna Keller',
  })
  const upload = await request.post('/api/buckets/receipts/files', {
    multipart: {
      file: {
        name: '2026-11-medical-certificate.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.7 certificat medical, arret 3 jours'),
      },
    },
  })
  expect(upload.status()).toBe(201)
  const { key } = await upload.json()

  // WHEN: Bruno names her file through the scratch bucket and the system bucket
  await signOut()
  await createAuthenticatedMember({
    email: 'bruno@claims.example',
    password: 'ClaimsPass123!',
    name: 'Bruno Vidal',
  })

  // THEN: neither serves it nor deletes it
  expect((await request.get(`/api/buckets/scratch/files/${key}`)).status()).toBe(404)
  expect((await request.get(`/api/buckets/system/files/${key}`)).status()).toBe(404)
  expect((await request.delete(`/api/buckets/scratch/files/${key}`)).status()).toBe(404)
  expect((await request.delete(`/api/buckets/system/files/${key}`)).status()).toBe(404)

  // AND: the certificate is still Anna's, byte for byte
  await signOut()
  await signIn({ email: 'anna@claims.example', password: 'ClaimsPass123!' })
  const survivor = await request.get(`/api/buckets/receipts/files/${key}`)
  expect(survivor.status()).toBe(200)
  expect(await survivor.text()).toBe('%PDF-1.7 certificat medical, arret 3 jours')
}

/** The fixtures the file-condition criteria need. */
type FileRuleFixtures = Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedViewer'
  | 'signIn'
  | 'signOut'
  | 'storage'
> & { readonly request: APIRequestContext }

/** APP-BUCKETS-PERM-028, shared by its @spec test and the regression. */
const expectDownloadConditionNarrowsToUploader = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  createAuthenticatedAdmin,
  signIn,
  signOut,
}: Pick<
  FileRuleFixtures,
  | 'startServerWithSchema'
  | 'request'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedAdmin'
  | 'signIn'
  | 'signOut'
>): Promise<void> => {
  // GIVEN: an expense-claims app whose receipts bucket lets every member
  // download, narrowed to the receipts each one uploaded
  await startServerWithSchema({
    name: 'expense-claims',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'receipts',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          fileRules: {
            download: {
              when: { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' },
            },
          },
        },
      },
    ],
  })

  // AND: Anna's taxi receipt in it
  await createAuthenticatedMember({
    email: 'anna@claims.example',
    password: 'ClaimsPass123!',
    name: 'Anna Keller',
  })
  const upload = await request.post('/api/buckets/receipts/files', {
    multipart: {
      file: {
        name: '2026-11-taxi-lyon.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.7 taxi Lyon Part-Dieu, 2026-11-12, 38,50 EUR'),
      },
    },
  })
  expect(upload.status()).toBe(201)
  const { key } = await upload.json()

  // WHEN: Bruno, another member, downloads it, and a key nobody uploaded
  await signOut()
  await createAuthenticatedMember({
    email: 'bruno@claims.example',
    password: 'ClaimsPass123!',
    name: 'Bruno Vidal',
  })
  const refused = await request.get(`/api/buckets/receipts/files/${key}`)
  const unknown = await request.get(
    '/api/buckets/receipts/files/7c2e9a14-5b3d-4f08-a1c6-2d9e8f7b6a50-2026-11-hotel-nantes.pdf'
  )

  // THEN: he is answered exactly as for the unknown key, headers included
  expect(unknown.status()).toBe(404)
  expect(refused.status()).toBe(404)
  expect(await refused.text()).toBe(await unknown.text())
  expectSameRefusalHeaders(refused, unknown)

  // AND (control): Anna, its uploader, downloads it byte for byte
  await signOut()
  await signIn({ email: 'anna@claims.example', password: 'ClaimsPass123!' })
  const own = await request.get(`/api/buckets/receipts/files/${key}`)
  expect(own.status()).toBe(200)
  expect(await own.text()).toBe('%PDF-1.7 taxi Lyon Part-Dieu, 2026-11-12, 38,50 EUR')

  // AND: an administrator is not narrowed by the condition
  await signOut()
  await createAuthenticatedAdmin({ email: 'controller@claims.example' })
  const admin = await request.get(`/api/buckets/receipts/files/${key}`)
  expect(admin.status()).toBe(200)
}

/** APP-BUCKETS-PERM-029, shared by its @spec test and the regression. */
const expectExemptRolesAndSignedOutVisitor = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  createAuthenticatedViewer,
  signIn,
  signOut,
}: Pick<
  FileRuleFixtures,
  | 'startServerWithSchema'
  | 'request'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedViewer'
  | 'signIn'
  | 'signOut'
>): Promise<void> => {
  // GIVEN: a client portal where clients (viewers) file their documents,
  // each reading only their own, and staff (members) read every client's;
  // and a drafts bucket open to every reader, narrowed to each uploader
  const ownFiles = { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' } as const
  await startServerWithSchema({
    name: 'accounting-client-portal',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'client-documents',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          fileRules: { download: { when: ownFiles, exemptRoles: ['member'] } },
        },
      },
      {
        name: 'drafts',
        permissions: {
          upload: 'authenticated',
          download: 'all',
          fileRules: { download: { when: ownFiles } },
        },
      },
    ],
  })

  // AND: Chloé, a client, files her tax notice and a draft
  await createAuthenticatedViewer({
    email: 'chloe@client.example',
    password: 'PortalPass123!',
    name: 'Chloé Martin',
  })
  const notice = await request.post('/api/buckets/client-documents/files', {
    multipart: {
      file: {
        name: 'avis-imposition-2026.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.7 avis d imposition 2026, foyer Martin'),
      },
    },
  })
  expect(notice.status()).toBe(201)
  const { key: noticeKey } = await notice.json()
  const draft = await request.post('/api/buckets/drafts/files', {
    multipart: {
      file: {
        name: 'questions-for-my-accountant.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Can I deduct the home office from March?'),
      },
    },
  })
  expect(draft.status()).toBe(201)
  const { key: draftKey } = await draft.json()

  // WHEN: David, another client, downloads her notice
  await signOut()
  await createAuthenticatedViewer({
    email: 'david@client.example',
    password: 'PortalPass123!',
    name: 'David Roux',
  })
  // THEN: the condition narrows him to his own documents
  expect((await request.get(`/api/buckets/client-documents/files/${noticeKey}`)).status()).toBe(404)

  // WHEN: Emma, of the staff, downloads it
  await signOut()
  await createAuthenticatedMember({
    email: 'emma@cabinet.example',
    password: 'PortalPass123!',
    name: 'Emma Petit',
  })
  // THEN: her role is exempt from the condition
  const staff = await request.get(`/api/buckets/client-documents/files/${noticeKey}`)
  expect(staff.status()).toBe(200)
  expect(await staff.text()).toBe('%PDF-1.7 avis d imposition 2026, foyer Martin')

  // WHEN: a signed-out visitor downloads Chloé's draft from the bucket open to all
  await signOut()
  const visitor = await request.get(`/api/buckets/drafts/files/${draftKey}`)

  // THEN: a condition naming the signed-in person admits no visitor
  expect(visitor.status()).toBe(404)

  // AND (control): Chloé still reads her own draft
  await signIn({ email: 'chloe@client.example', password: 'PortalPass123!' })
  expect((await request.get(`/api/buckets/drafts/files/${draftKey}`)).status()).toBe(200)
}

/** APP-BUCKETS-PERM-030, shared by its @spec test and the regression. */
const expectDeleteConditionRefusesOthers = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  signIn,
  signOut,
}: Pick<
  FileRuleFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedMember' | 'signIn' | 'signOut'
>): Promise<void> => {
  // GIVEN: a studio whose shared drive lets every member delete, narrowed
  // to the files each one uploaded
  await startServerWithSchema({
    name: 'studio-shared-drive',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'shared-drive',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          delete: 'authenticated',
          fileRules: {
            delete: { when: { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' } },
          },
        },
      },
    ],
  })

  // AND: Anna's moodboard in it
  await createAuthenticatedMember({
    email: 'anna@studio.example',
    password: 'StudioPass123!',
    name: 'Anna Keller',
  })
  const upload = await request.post('/api/buckets/shared-drive/files', {
    multipart: {
      file: {
        name: 'moodboard-brasserie-lumiere.png',
        mimeType: 'image/png',
        buffer: Buffer.from('moodboard, brasserie Lumière, palette ocre'),
      },
    },
  })
  expect(upload.status()).toBe(201)
  const { key } = await upload.json()

  // WHEN: Bruno deletes it, and a key nobody uploaded
  await signOut()
  await createAuthenticatedMember({
    email: 'bruno@studio.example',
    password: 'StudioPass123!',
    name: 'Bruno Vidal',
  })
  const refused = await request.delete(`/api/buckets/shared-drive/files/${key}`)
  const unknown = await request.delete(
    '/api/buckets/shared-drive/files/0d4f6a2c-8e1b-4c37-9a5d-6b2e1f0c9d84-moodboard-old.png'
  )

  // THEN: he is answered as for the unknown key, headers included
  expect(unknown.status()).toBe(404)
  expect(refused.status()).toBe(404)
  expect(await refused.json()).toEqual(await unknown.json())
  expectSameRefusalHeaders(refused, unknown)

  // AND: the moodboard is still there, and Bruno may still read it
  const survivor = await request.get(`/api/buckets/shared-drive/files/${key}`)
  expect(survivor.status()).toBe(200)
  expect(await survivor.text()).toBe('moodboard, brasserie Lumière, palette ocre')

  // AND (control): Anna, its uploader, deletes it
  await signOut()
  await signIn({ email: 'anna@studio.example', password: 'StudioPass123!' })
  expect((await request.delete(`/api/buckets/shared-drive/files/${key}`)).status()).toBe(204)
  expect((await request.get(`/api/buckets/shared-drive/files/${key}`)).status()).toBe(404)
}

/** APP-BUCKETS-PERM-031, shared by its @spec test and the regression. */
const expectUploadConditionOnFolder = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  signOut,
  storage,
}: Pick<
  FileRuleFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedMember' | 'signOut' | 'storage'
>): Promise<void> => {
  // GIVEN: an expense-claims app where each member files receipts under a
  // folder named by their own account id
  await startServerWithSchema({
    name: 'expense-claims-folders',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'receipts',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          fileRules: {
            upload: { when: { field: 'folder', operator: 'eq', value: '$currentUser.id' } },
          },
        },
      },
    ],
  })
  const bruno = await createAuthenticatedMember({
    email: 'bruno@claims.example',
    password: 'ClaimsPass123!',
    name: 'Bruno Vidal',
  })
  await signOut()
  const anna = await createAuthenticatedMember({
    email: 'anna@claims.example',
    password: 'ClaimsPass123!',
    name: 'Anna Keller',
  })

  // WHEN: Anna files a receipt under her own folder
  const own = await request.post('/api/buckets/receipts/files', {
    multipart: {
      file: annaReceipt('2026-11-train-paris.pdf'),
      path: `${anna.user.id}/2026-11-train-paris.pdf`,
    },
  })

  // THEN: it is stored there
  expect(own.status()).toBe(201)
  expect(
    (
      await request.get(`/api/buckets/receipts/files/${anna.user.id}/2026-11-train-paris.pdf`)
    ).status()
  ).toBe(200)

  // WHEN: she files one under Bruno's folder, and one with no folder at all
  const foreign = await request.post('/api/buckets/receipts/files', {
    multipart: {
      file: annaReceipt('2026-11-dinner-client.pdf'),
      path: `${bruno.user.id}/2026-11-dinner-client.pdf`,
    },
  })
  const loose = await request.post('/api/buckets/receipts/files', {
    multipart: { file: annaReceipt('2026-11-parking.pdf') },
  })

  // THEN: both are refused as a role the bucket refuses, and nothing is stored
  expect(foreign.status()).toBe(404)
  expect(loose.status()).toBe(404)
  expect(
    (
      await request.get(`/api/buckets/receipts/files/${bruno.user.id}/2026-11-dinner-client.pdf`)
    ).status()
  ).toBe(404)
  const stored = await storage.listFiles()
  expect(stored.some((file) => file.key.includes('2026-11-dinner-client.pdf'))).toBe(false)
  expect(stored.some((file) => file.key.includes('2026-11-parking.pdf'))).toBe(false)
}

/** APP-BUCKETS-PERM-032, shared by its @spec test and the regression. */
const expectListingFilteredByDownloadCondition = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  createAuthenticatedAdmin,
  signOut,
}: Pick<
  FileRuleFixtures,
  | 'startServerWithSchema'
  | 'request'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedAdmin'
  | 'signOut'
>): Promise<void> => {
  // GIVEN: the receipts bucket narrowed to each uploader, and a public flyers bucket
  await startServerWithSchema({
    name: 'expense-claims-listing',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'receipts',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          fileRules: {
            download: {
              when: { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' },
            },
          },
        },
      },
      { name: 'flyers', public: true, permissions: { upload: 'authenticated' } },
    ],
  })
  const store = async (bucket: string, name: string): Promise<string> => {
    const resp = await request.post(`/api/buckets/${bucket}/files`, {
      multipart: {
        file: { name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.7 ${name}`) },
      },
    })
    expect(resp.status()).toBe(201)
    return ((await resp.json()) as { readonly key: string }).key
  }

  // AND: Bruno's two receipts, then Anna's three, stored in that order
  await createAuthenticatedMember({
    email: 'bruno@claims.example',
    password: 'ClaimsPass123!',
    name: 'Bruno Vidal',
  })
  const brunoKeys = [
    await store('receipts', 'bruno-2026-10-hotel-lille.pdf'),
    await store('receipts', 'bruno-2026-10-train-lille.pdf'),
  ]
  await store('flyers', 'open-day-2026-12.pdf')
  await signOut()
  await createAuthenticatedMember({
    email: 'anna@claims.example',
    password: 'ClaimsPass123!',
    name: 'Anna Keller',
  })
  const annaKeys = [
    await store('receipts', 'anna-2026-11-taxi.pdf'),
    await store('receipts', 'anna-2026-11-lunch.pdf'),
    await store('receipts', 'anna-2026-11-parking.pdf'),
  ]

  // WHEN: Anna lists the bucket two files at a time
  const first = await request.get('/api/buckets/receipts/files?limit=2')
  expect(first.status()).toBe(200)
  const page1 = (await first.json()) as {
    readonly items: readonly { readonly key: string; readonly filename: string }[]
    readonly nextCursor: string | null
  }
  expect(page1.nextCursor).not.toBeNull()
  const second = await request.get(
    `/api/buckets/receipts/files?limit=2&cursor=${encodeURIComponent(page1.nextCursor ?? '')}`
  )
  expect(second.status()).toBe(200)
  const page2 = (await second.json()) as typeof page1

  // THEN: two pages hold her three receipts, newest first, and nothing else
  expect(page1.items.map((item) => item.key)).toEqual([annaKeys[2], annaKeys[1]])
  expect(page2.items.map((item) => item.key)).toEqual([annaKeys[0]])
  expect(page2.nextCursor).toBeNull()
  const listed = [...page1.items, ...page2.items]
  expect(listed.map((item) => item.filename)).toEqual([
    'anna-2026-11-parking.pdf',
    'anna-2026-11-lunch.pdf',
    'anna-2026-11-taxi.pdf',
  ])
  expect(listed.some((item) => brunoKeys.includes(item.key))).toBe(false)

  // AND: the listing and the download agree: every listed file downloads
  for (const item of listed) {
    expect((await request.get(`/api/buckets/receipts/files/${item.key}`)).status()).toBe(200)
  }

  // AND: an administrator lists all five
  await signOut()
  await createAuthenticatedAdmin({ email: 'controller@claims.example' })
  const all = (await (await request.get('/api/buckets/receipts/files')).json()) as typeof page1
  expect(all.items.map((item) => item.key).toSorted()).toEqual(
    [...brunoKeys, ...annaKeys].toSorted()
  )

  // AND: a signed-out visitor lists neither bucket, the public one included
  await signOut()
  expect((await request.get('/api/buckets/receipts/files')).status()).toBe(404)
  expect((await request.get('/api/buckets/flyers/files')).status()).toBe(404)
}

/** APP-BUCKETS-PERM-033, shared by its @spec test and the regression. */
const expectNoLinkForRefusedFiles = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  signOut,
}: Pick<
  FileRuleFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedMember' | 'signOut'
>): Promise<void> => {
  // GIVEN: the receipts bucket whose members sign links, narrowed to their
  // own receipts and to their own folder
  await startServerWithSchema({
    name: 'expense-claims-links',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'receipts',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          sign: 'authenticated',
          signUpload: 'authenticated',
          fileRules: {
            download: {
              when: { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' },
            },
            upload: { when: { field: 'folder', operator: 'eq', value: '$currentUser.id' } },
          },
        },
      },
    ],
  })
  const store = async (folder: string, name: string): Promise<string> => {
    const resp = await request.post('/api/buckets/receipts/files', {
      multipart: {
        file: { name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.7 ${name}`) },
        path: `${folder}/${name}`,
      },
    })
    expect(resp.status()).toBe(201)
    return ((await resp.json()) as { readonly key: string }).key
  }
  const anna = await createAuthenticatedMember({
    email: 'anna@claims.example',
    password: 'ClaimsPass123!',
    name: 'Anna Keller',
  })
  const annaKey = await store(anna.user.id, '2026-11-taxi.pdf')
  await signOut()
  const bruno = await createAuthenticatedMember({
    email: 'bruno@claims.example',
    password: 'ClaimsPass123!',
    name: 'Bruno Vidal',
  })
  const brunoKey = await store(bruno.user.id, '2026-11-hotel.pdf')

  // WHEN: Bruno asks a download link for Anna's receipt
  const refused = await request.post('/api/buckets/receipts/sign', { data: { path: annaKey } })

  // THEN: none is minted
  expect(refused.status()).toBe(404)

  // WHEN: he asks a batch holding Anna's receipt and his own
  const batch = await request.post('/api/buckets/receipts/sign/batch', {
    data: { files: [{ path: annaKey }, { path: brunoKey }] },
  })
  expect(batch.status()).toBe(200)
  const { results } = (await batch.json()) as {
    readonly results: readonly Record<string, string>[]
  }

  // THEN: Anna's entry is not_found, his own carries a working link
  expect(results[0]).toEqual({ path: annaKey, error: 'not_found' })
  expect(results[1]?.['signedUrl']).toContain('token=')
  const own = await fetch(results[1]?.['signedUrl'] ?? '')
  expect(own.status).toBe(200)
  expect(await own.text()).toBe('%PDF-1.7 2026-11-hotel.pdf')

  // WHEN: he asks an upload link into Anna's folder, and one into his own
  const foreignUpload = await request.post('/api/buckets/receipts/sign', {
    data: { path: `${anna.user.id}/2026-11-dinner.pdf`, operation: 'upload' },
  })
  const ownUpload = await request.post('/api/buckets/receipts/sign', {
    data: { path: `${bruno.user.id}/2026-11-dinner.pdf`, operation: 'upload' },
  })

  // THEN: only the one into his own folder is minted
  expect(foreignUpload.status()).toBe(404)
  expect(ownUpload.status()).toBe(200)
}

/** APP-BUCKETS-PERM-034, shared by its @spec test and the regression. */
const expectRecordReaderGetsNoHiddenLink = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  signIn,
  signOut,
}: Pick<
  FileRuleFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedMember' | 'signIn' | 'signOut'
>): Promise<void> => {
  // GIVEN: an expense-claims table every member reads, its receipt column
  // bound to a bucket narrowed to each uploader
  await startServerWithSchema({
    name: 'expense-claims-records',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'receipts',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          fileRules: {
            download: {
              when: { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' },
            },
          },
        },
      },
    ],
    tables: [
      {
        id: 1,
        name: 'claims',
        permissions: { read: 'authenticated', create: 'authenticated' },
        fields: [
          { id: 1, name: 'label', type: 'single-line-text' },
          { id: 2, name: 'receipt', type: 'single-attachment', bucket: 'receipts' },
        ],
      },
    ],
  })

  // AND: Anna's claim, with its receipt
  await createAuthenticatedMember({
    email: 'anna@claims.example',
    password: 'ClaimsPass123!',
    name: 'Anna Keller',
  })
  const upload = await request.post('/api/buckets/receipts/files', {
    multipart: {
      file: {
        name: '2026-11-taxi-lyon.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.7 taxi Lyon, 38,50 EUR'),
      },
    },
  })
  expect(upload.status()).toBe(201)
  const { key } = await upload.json()
  const created = await request.post('/api/tables/claims/records', {
    data: { label: 'Taxi Lyon, client visit', receipt: key },
  })
  expect(created.status()).toBe(201)

  // WHEN: Bruno, who may read the claim, reads it
  await signOut()
  await createAuthenticatedMember({
    email: 'bruno@claims.example',
    password: 'ClaimsPass123!',
    name: 'Bruno Vidal',
  })
  const asBruno = await (await request.get('/api/tables/claims/records')).json()

  // THEN: he reads the claim, but its receipt carries no link
  expect(asBruno.records).toHaveLength(1)
  expect(asBruno.records[0].fields.label).toBe('Taxi Lyon, client visit')
  expect(asBruno.records[0].fields.receipt.signedUrl).toBeUndefined()
  expect(asBruno.records[0].fields.receipt.signedUrlExpiresAt).toBeUndefined()

  // AND (control): Anna reading the same claim receives a working link
  await signOut()
  await signIn({ email: 'anna@claims.example', password: 'ClaimsPass123!' })
  const asAnna = await (await request.get('/api/tables/claims/records')).json()
  const link = asAnna.records[0].fields.receipt.signedUrl as string
  expect(link).toContain('token=')
  const fetched = await fetch(link)
  expect(fetched.status).toBe(200)
  expect(await fetched.text()).toBe('%PDF-1.7 taxi Lyon, 38,50 EUR')
}

// ── File conditions at every door and in every answer (038 to 046) ───────

/** A condition admitting only the files the caller uploaded. */
const OWN_FILES = { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' } as const

/** The fixtures these file-condition criteria need. */
type CorrectionFixtures = FileRuleFixtures & Pick<ServerFixtures, 'executeQuery'>

/** Anna Keller and Bruno Vidal, the two members of the expense-claims apps. */
const ANNA = { email: 'anna@claims.example', password: 'ClaimsPass123!', name: 'Anna Keller' }
const BRUNO = { email: 'bruno@claims.example', password: 'ClaimsPass123!', name: 'Bruno Vidal' }

/**
 * Store `text` as a file named `name` in `bucket`, at `path` when given, and
 * answer the response (the caller asserts on its status).
 */
const postFile = (
  request: APIRequestContext,
  bucket: string,
  file: { readonly name: string; readonly text: string; readonly mimeType?: string },
  path?: string
): Promise<APIResponse> =>
  request.post(`/api/buckets/${bucket}/files`, {
    multipart: {
      file: {
        name: file.name,
        mimeType: file.mimeType ?? 'application/pdf',
        buffer: Buffer.from(file.text),
      },
      ...(path === undefined ? {} : { path }),
    },
  })

/** Store a file and answer the key it was stored under. */
const storedKey = async (
  request: APIRequestContext,
  bucket: string,
  file: { readonly name: string; readonly text: string; readonly mimeType?: string },
  path?: string
): Promise<string> => {
  const response = await postFile(request, bucket, file, path)
  expect(response.status()).toBe(201)
  return ((await response.json()) as { readonly key: string }).key
}

/** APP-BUCKETS-PERM-038, shared by its @spec test and the regression. */
const expectListingOnlyWhereConditionDeclared = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  createAuthenticatedAdmin,
  signOut,
}: Pick<
  FileRuleFixtures,
  | 'startServerWithSchema'
  | 'request'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedAdmin'
  | 'signOut'
>): Promise<void> => {
  // GIVEN: an expense-claims app with a receipts bucket narrowed to each
  // uploader, beside a team-photos bucket every member downloads from, which
  // declares no condition
  await startServerWithSchema({
    name: 'expense-claims-listing-scope',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'receipts',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          fileRules: { download: { when: OWN_FILES } },
        },
      },
      { name: 'team-photos', permissions: { upload: 'authenticated', download: 'authenticated' } },
    ],
  })

  // AND: Anna's receipt and her photo of the team seminar
  await createAuthenticatedMember(ANNA)
  await storedKey(request, 'receipts', {
    name: '2026-11-taxi-lyon.pdf',
    text: '%PDF-1.7 taxi Lyon',
  })
  await storedKey(request, 'team-photos', {
    name: 'seminar-annecy-2026.png',
    text: 'seminaire Annecy, photo de groupe',
    mimeType: 'image/png',
  })

  // AND: Bruno's own receipt
  await signOut()
  await createAuthenticatedMember(BRUNO)
  const brunoKey = await storedKey(request, 'receipts', {
    name: '2026-11-hotel-lille.pdf',
    text: '%PDF-1.7 hotel Lille',
  })

  // WHEN: Bruno lists a bucket the app does not declare, the built-in system
  // bucket, the engine's avatar bucket and the bucket without a condition
  const unknown = await request.get('/api/buckets/no-such-bucket/files')
  expect(unknown.status()).toBe(404)
  const unknownBody = await unknown.text()
  for (const bucket of ['system', 'avatars', 'team-photos']) {
    const listed = await request.get(`/api/buckets/${bucket}/files`)

    // THEN: each answers the unknown bucket's 404, body and headers alike
    expect(listed.status()).toBe(404)
    expect(await listed.text()).toBe(unknownBody)
    expectSameRefusalHeaders(listed, unknown)
  }

  // AND (control): the bucket that states a condition lists his own receipt only
  const receipts = await request.get('/api/buckets/receipts/files')
  expect(receipts.status()).toBe(200)
  const page = (await receipts.json()) as { readonly items: readonly { readonly key: string }[] }
  expect(page.items.map((item) => item.key)).toEqual([brunoKey])

  // WHEN: an administrator lists the system bucket and the bucket without a condition
  await signOut()
  await createAuthenticatedAdmin({ email: 'controller@claims.example' })

  // THEN: she is answered as for an unknown bucket too
  for (const bucket of ['system', 'team-photos']) {
    const listed = await request.get(`/api/buckets/${bucket}/files`)
    expect(listed.status()).toBe(404)
    expect(await listed.text()).toBe(unknownBody)
  }
}

/** What a manual trigger answers the person who pressed it. */
interface RunAnswer {
  readonly id: string
  readonly status: string
  readonly error?: string
  readonly output?: Record<string, unknown>
}

/** Start `automation` by hand, as the signed-in person, with `data` as its input. */
const startByHand = async (
  request: APIRequestContext,
  automation: string,
  data: Readonly<Record<string, unknown>>
): Promise<RunAnswer> => {
  const response = await request.post(`/api/automations/${automation}/trigger`, { data })
  expect(response.status()).toBe(200)
  return (await response.json()) as RunAnswer
}

/** What a starter can tell two runs apart by: status, error and output. */
const seenOfRun = (answer: RunAnswer) => ({
  status: answer.status,
  error: answer.error,
  output: answer.output,
})

/** The refusal a run carries: its failed step's error, or the error its output reports. */
const refusalOfRun = (answer: RunAnswer): unknown => answer.error ?? answer.output?.['error']

/** One step, named `desk`, as the whole of an automation. */
const deskStep = (step: Readonly<Record<string, unknown>>) => [{ name: 'desk', ...step }]

/** An automation any member starts by hand, its one step `desk`. */
const byHand = (name: string, label: string, step: Readonly<Record<string, unknown>>) => ({
  name,
  trigger: { type: 'manual', label, requiredRole: 'member' },
  actions: deskStep(step),
})

/** A text file named `name` holding `body`, as a library reader stores it. */
const textFile = (name: string, body: string) => ({ name, text: body, mimeType: 'text/plain' })

/** The receipts app of the validation criteria, with a claims table and the download condition `rule`. */
const receiptsWithClaims = (rule: string): string =>
  [
    receiptsConfig(['download:', `  when: ${rule}`]),
    'tables:',
    '  - id: 1',
    '    name: claims',
    '    fields: [{ id: 1, name: label, type: single-line-text }]',
  ].join('\n')

/** An app with no auth whose drop box takes anyone's upload under the condition `rule`. */
const openDropBox = (rule: string): string =>
  [
    'name: open-drop-box',
    'buckets:',
    '  - name: drop-box',
    '    permissions:',
    '      upload: all',
    '      fileRules:',
    '        upload:',
    `          when: ${rule}`,
  ].join('\n')

/** APP-BUCKETS-PERM-039, shared by its @spec test and the regression. */
const expectHandStartedRunJudgedByConditions = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  createAuthenticatedAdmin,
  signIn,
  signOut,
  executeQuery,
}: Pick<
  CorrectionFixtures,
  | 'startServerWithSchema'
  | 'request'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedAdmin'
  | 'signIn'
  | 'signOut'
  | 'executeQuery'
>): Promise<void> => {
  // GIVEN: an expense desk whose receipts bucket lets every member download
  // and delete, each narrowed to the receipts she uploaded, and which no
  // table stores into: a hand-started run already reaches a file of a bucket
  // an attachment field stores into only when it wrote the file or read its
  // key from a record, whatever the condition says, so the condition is the
  // only judge of a typed key here. A claim's scan is stored in a second
  // bucket, narrowed the same way. Members press buttons that fetch, list and
  // remove a receipt by the key they type, and read a claim; the same claim
  // read also runs behind a webhook nobody signs in to
  const readClaim = {
    type: 'record',
    operator: 'read',
    props: { table: 'claims', id: '{{trigger.data.claim}}' },
  }
  await startServerWithSchema({
    name: 'expense-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'receipts',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          delete: 'authenticated',
          fileRules: { download: { when: OWN_FILES }, delete: { when: OWN_FILES } },
        },
      },
      {
        name: 'claim-scans',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          fileRules: { download: { when: OWN_FILES } },
        },
      },
    ],
    tables: [
      {
        id: 1,
        name: 'claims',
        permissions: { read: 'authenticated', create: 'authenticated' },
        fields: [
          { id: 1, name: 'label', type: 'single-line-text' },
          { id: 2, name: 'receipt', type: 'single-attachment', bucket: 'claim-scans' },
        ],
      },
    ],
    automations: [
      byHand('fetch-receipt', 'Fetch a receipt', {
        type: 'file',
        operator: 'download',
        props: { key: '{{trigger.data.key}}' },
      }),
      byHand('list-receipts', 'List receipts', {
        type: 'file',
        operator: 'list',
        props: { prefix: '{{trigger.data.prefix}}' },
      }),
      byHand('remove-receipt', 'Remove a receipt', {
        type: 'file',
        operator: 'delete',
        props: { key: '{{trigger.data.key}}' },
      }),
      byHand('read-claim', 'Read a claim', readClaim),
      {
        name: 'read-claim-nightly',
        trigger: { type: 'webhook', method: 'POST' },
        actions: deskStep(readClaim),
      },
    ],
  } as AppEncoded)

  // AND: Anna's taxi receipt, its scan attached to her claim, and Bruno's hotel receipt
  await createAuthenticatedMember(ANNA)
  const annaKey = await storedKey(
    request,
    'receipts',
    { name: '2026-11-taxi-lyon.pdf', text: '%PDF-1.7 taxi Lyon, 38,50 EUR' },
    'claims/2026-11-taxi-lyon.pdf'
  )
  const annaScan = await storedKey(request, 'claim-scans', {
    name: '2026-11-taxi-lyon-scan.pdf',
    text: '%PDF-1.7 scan, taxi Lyon',
  })
  const created = await request.post('/api/tables/claims/records', {
    data: { label: 'Taxi Lyon, client visit', receipt: annaScan },
  })
  expect(created.status()).toBe(201)
  const claimId = ((await created.json()) as { readonly id: number | string }).id
  await signOut()
  await createAuthenticatedMember(BRUNO)
  const brunoKey = await storedKey(
    request,
    'receipts',
    { name: '2026-11-hotel-lille.pdf', text: '%PDF-1.7 hotel Lille, 1 nuit' },
    'claims/2026-11-hotel-lille.pdf'
  )

  // WHEN: Bruno, by hand, fetches Anna's receipt by its key, then a key nothing holds
  const fetched = await startByHand(request, 'fetch-receipt', { key: annaKey })
  const fetchedMissing = await startByHand(request, 'fetch-receipt', {
    key: 'claims/2026-11-nothing.pdf',
  })

  // THEN: both answer Resource not found, alike, and stage no copy
  expect(refusalOfRun(fetched)).toBe('Resource not found')
  expect(seenOfRun(fetchedMissing)).toEqual(seenOfRun(fetched))
  expect(fetched.output?.['tempKey']).toBeUndefined()

  // WHEN: he lists the claims folder by hand
  const listed = await startByHand(request, 'list-receipts', { prefix: 'claims/' })

  // THEN: only his own receipt is listed
  expect(listed.status).toBe('completed')
  expect(listed.output?.['files']).toEqual([{ key: brunoKey }])

  // WHEN: he removes Anna's receipt by hand, then a key nothing holds
  const removed = await startByHand(request, 'remove-receipt', { key: annaKey })
  const removedMissing = await startByHand(request, 'remove-receipt', {
    key: 'claims/2026-11-nothing.pdf',
  })

  // THEN: both answer Resource not found, alike
  expect(refusalOfRun(removed)).toBe('Resource not found')
  expect(seenOfRun(removedMissing)).toEqual(seenOfRun(removed))

  // WHEN: he reads Anna's claim by hand, which the table lets him read
  const claimAsBruno = await startByHand(request, 'read-claim', { claim: claimId })

  // THEN: the claim is read, but its receipt carries no link
  expect(claimAsBruno.status).toBe('completed')
  expect(JSON.stringify(claimAsBruno.output)).toContain('Taxi Lyon, client visit')
  expect(JSON.stringify(claimAsBruno.output)).not.toContain('token=')

  // AND (control): he fetches his own receipt by hand
  const own = await startByHand(request, 'fetch-receipt', { key: brunoKey })
  expect(own.status).toBe('completed')
  expect(own.output?.['tempKey']).toBeDefined()

  // AND (control): he removes his own receipt by hand, and it is gone
  const ownRemoved = await startByHand(request, 'remove-receipt', { key: brunoKey })
  expect(ownRemoved.status).toBe('completed')
  expect(refusalOfRun(ownRemoved)).toBeUndefined()
  expect((await request.get(`/api/buckets/receipts/files/${brunoKey}`)).status()).toBe(404)

  // AND (control): Anna's receipt survived, and her own reading of the claim carries a link
  await signOut()
  await signIn({ email: ANNA.email, password: ANNA.password })
  expect((await request.get(`/api/buckets/receipts/files/${annaKey}`)).status()).toBe(200)
  const claimAsAnna = await startByHand(request, 'read-claim', { claim: claimId })
  expect(JSON.stringify(claimAsAnna.output)).toContain('token=')

  // AND (control): the run nobody started reads the claim with its link
  const nightly = await request.post('/api/automations/read-claim-nightly/webhook', {
    data: { claim: claimId },
  })
  expect(nightly.status()).toBe(200)
  const run = await getLatestRunByName(executeQuery, 'read-claim-nightly')
  const [step] = await findRunSteps(executeQuery, run.id)
  expect(step?.status).not.toBe('failed')
  expect(JSON.stringify(step?.output)).toContain('token=')

  // AND (control): an administrator who starts the fetch by hand reads Anna's receipt
  await signOut()
  await createAuthenticatedAdmin({ email: 'controller@claims.example' })
  const admin = await startByHand(request, 'fetch-receipt', { key: annaKey })
  expect(admin.status).toBe('completed')
  expect(admin.output?.['tempKey']).toBeDefined()
}

/** The claims app of the record criteria: a receipts bucket narrowed to each uploader. */
const claimsWithNarrowedReceipts = (name: string): AppEncoded => ({
  name,
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [
    {
      name: 'receipts',
      permissions: {
        upload: 'authenticated',
        download: 'authenticated',
        fileRules: { download: { when: OWN_FILES } },
      },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'claims',
      permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        { id: 2, name: 'receipt', type: 'single-attachment', bucket: 'receipts' },
      ],
    },
  ],
})

/** The id a record create answers with, as its update names it. */
const createdId = async (response: APIResponse): Promise<number | string> =>
  ((await response.json()) as { readonly id: number | string }).id

/** APP-BUCKETS-PERM-040, shared by its @spec test and the regression. */
const expectRecordWriteNamesOnlyDownloadableFiles = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  createAuthenticatedAdmin,
  signIn,
  signOut,
}: Pick<
  FileRuleFixtures,
  | 'startServerWithSchema'
  | 'request'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedAdmin'
  | 'signIn'
  | 'signOut'
>): Promise<void> => {
  // GIVEN: an expense-claims table every member writes, its receipts bucket
  // narrowed to each uploader, and Anna's taxi receipt in it
  await startServerWithSchema(claimsWithNarrowedReceipts('expense-claims-references'))
  await createAuthenticatedMember(ANNA)
  const annaKey = await storedKey(request, 'receipts', {
    name: '2026-11-taxi-lyon.pdf',
    text: '%PDF-1.7 taxi Lyon, 38,50 EUR',
  })

  // AND: Bruno's own hotel receipt
  await signOut()
  await createAuthenticatedMember(BRUNO)
  const brunoKey = await storedKey(request, 'receipts', {
    name: '2026-11-hotel-lille.pdf',
    text: '%PDF-1.7 hotel Lille, 1 nuit',
  })

  // WHEN: Bruno files a claim naming Anna's receipt by its key, then one naming a key nothing holds
  const named = await request.post('/api/tables/claims/records', {
    data: { label: 'Taxi Lyon', receipt: annaKey },
  })
  const missing = await request.post('/api/tables/claims/records', {
    data: { label: 'Taxi Lyon', receipt: 'receipts-2026-11-nothing.pdf' },
  })

  // THEN: both are refused alike, with the message an inaccessible file earns
  expect(missing.status()).toBe(400)
  expect(named.status()).toBe(400)
  const refusal = (await named.json()) as { readonly message: string }
  expect(refusal).toEqual(await missing.json())
  expect(refusal.message).toBe(
    "Attachment must reference a file uploaded to this field's bucket that you can access"
  )

  // AND (control): he files a claim naming his own receipt
  const ownClaim = await request.post('/api/tables/claims/records', {
    data: { label: 'Hotel Lille, trade fair', receipt: brunoKey },
  })
  expect(ownClaim.status()).toBe(201)
  const brunoClaimId = await createdId(ownClaim)

  // WHEN: he edits his own claim to name Anna's receipt, then a key nothing holds
  const updated = await request.patch(`/api/tables/claims/records/${brunoClaimId}`, {
    data: { fields: { receipt: annaKey } },
  })
  const updatedMissing = await request.patch(`/api/tables/claims/records/${brunoClaimId}`, {
    data: { fields: { receipt: 'receipts-2026-11-nothing.pdf' } },
  })

  // THEN: the edit is refused exactly as the create was
  expect(updatedMissing.status()).toBe(400)
  expect(updated.status()).toBe(400)
  expect(await updated.json()).toEqual(await updatedMissing.json())

  // WHEN: he files claims in one batch naming her receipt, then one naming a key nothing holds
  const batched = await request.post('/api/tables/claims/records/batch', {
    data: { records: [{ fields: { label: 'Taxi Lyon', receipt: annaKey } }] },
  })
  const batchedMissing = await request.post('/api/tables/claims/records/batch', {
    data: {
      records: [{ fields: { label: 'Taxi Lyon', receipt: 'receipts-2026-11-nothing.pdf' } }],
    },
  })

  // THEN: the batch is refused exactly as one naming a key nothing holds
  expect(batchedMissing.ok()).toBe(false)
  expect(batched.status()).toBe(batchedMissing.status())
  expect(await batched.json()).toEqual(await batchedMissing.json())

  // AND (control): Anna files a claim naming hers
  await signOut()
  await signIn({ email: ANNA.email, password: ANNA.password })
  const annaClaim = await request.post('/api/tables/claims/records', {
    data: { label: 'Taxi Lyon, client visit', receipt: annaKey },
  })
  expect(annaClaim.status()).toBe(201)
  const annaClaimId = await createdId(annaClaim)

  // AND: her other receipts of the trip, one for each control below. A record
  // update deletes the file it replaces, so each control names a file of its
  // own that no other write replaces, whatever order the controls run in
  const correctedKey = await storedKey(request, 'receipts', {
    name: '2026-11-taxi-lyon-corrige.pdf',
    text: '%PDF-1.7 taxi Lyon, 41,20 EUR',
  })
  const returnKey = await storedKey(request, 'receipts', {
    name: '2026-11-taxi-lyon-retour.pdf',
    text: '%PDF-1.7 taxi Lyon retour, 36,90 EUR',
  })
  const parkingKey = await storedKey(request, 'receipts', {
    name: '2026-11-parking-part-dieu.pdf',
    text: '%PDF-1.7 parking Part-Dieu, 18,00 EUR',
  })
  const tollKey = await storedKey(request, 'receipts', {
    name: '2026-11-peage-a7.pdf',
    text: '%PDF-1.7 peage A7 Vienne, 9,40 EUR',
  })

  // AND (control): she edits her claim to name the corrected receipt
  const annaUpdate = await request.patch(`/api/tables/claims/records/${annaClaimId}`, {
    data: { fields: { receipt: correctedKey } },
  })
  expect(annaUpdate.status()).toBe(200)

  // AND (control): in a batch she files a claim naming her return receipt, and
  // in another she edits her first claim to name her parking receipt
  const annaBatch = await request.post('/api/tables/claims/records/batch', {
    data: { records: [{ fields: { label: 'Taxi Lyon, return', receipt: returnKey } }] },
  })
  expect(annaBatch.status()).toBe(201)
  const annaBatchUpdate = await request.patch('/api/tables/claims/records/batch', {
    data: { records: [{ id: annaClaimId, fields: { receipt: parkingKey } }] },
  })
  expect(annaBatchUpdate.status()).toBe(200)

  // AND (control): an administrator, whom no condition narrows, edits Bruno's
  // claim to name Anna's toll receipt, which Bruno's own condition hides
  await signOut()
  await createAuthenticatedAdmin({ email: 'controller@claims.example' })
  const adminUpdate = await request.patch(`/api/tables/claims/records/${brunoClaimId}`, {
    data: { fields: { receipt: tollKey } },
  })
  expect(adminUpdate.status()).toBe(200)
}

/** APP-BUCKETS-PERM-041, shared by its @spec test and the regression. */
const expectConditionWinsOverOperatorPublicKeys = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  signIn,
  signOut,
}: Pick<
  FileRuleFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedMember' | 'signIn' | 'signOut'
>): Promise<void> => {
  // GIVEN: the operator serves every key under `receipts/` without a session,
  // and the app's receipts bucket narrows downloads to each uploader
  await startServerWithSchema(claimsWithNarrowedReceipts('expense-claims-public-paths'), {
    env: { STORAGE_PUBLIC_PATHS: 'receipts/' },
  })
  await createAuthenticatedMember(ANNA)
  const annaKey = await storedKey(
    request,
    'receipts',
    { name: '2026-11-taxi-lyon.pdf', text: '%PDF-1.7 taxi Lyon, 38,50 EUR' },
    'receipts/2026-11-taxi-lyon.pdf'
  )

  // WHEN: Bruno downloads her receipt, and a key under the same prefix nothing holds
  await signOut()
  await createAuthenticatedMember(BRUNO)
  const refused = await request.get(`/api/buckets/receipts/files/${annaKey}`)
  const unknown = await request.get('/api/buckets/receipts/files/receipts/2026-11-nothing.pdf')

  // THEN: the condition is judged: he is answered as for the unknown key
  expect(unknown.status()).toBe(404)
  expect(refused.status()).toBe(404)
  expect(await refused.text()).toBe(await unknown.text())

  // AND: a signed-out visitor is refused too
  await signOut()
  expect((await request.get(`/api/buckets/receipts/files/${annaKey}`)).status()).toBe(404)

  // AND (control): Anna downloads it
  await signIn({ email: ANNA.email, password: ANNA.password })
  const own = await request.get(`/api/buckets/receipts/files/${annaKey}`)
  expect(own.status()).toBe(200)
  expect(await own.text()).toBe('%PDF-1.7 taxi Lyon, 38,50 EUR')

  // GIVEN: the same instance restarted by an operator who makes every file
  // public by default; its accounts are kept, so Anna signs in again
  await startServerWithSchema(claimsWithNarrowedReceipts('expense-claims-public-paths'), {
    env: { STORAGE_DEFAULT_ACCESS: 'public' },
  })
  await signIn({ email: ANNA.email, password: ANNA.password })
  const receiptKey = await storedKey(request, 'receipts', {
    name: '2026-11-lunch-client.pdf',
    text: '%PDF-1.7 dejeuner client, 64,00 EUR',
  })
  const created = await request.post('/api/tables/claims/records', {
    data: { label: 'Client lunch', receipt: receiptKey },
  })
  expect(created.status()).toBe(201)

  // WHEN: Bruno reads the claim, and tries every link its receipt carries
  await signOut()
  await signIn({ email: BRUNO.email, password: BRUNO.password })
  const asBruno = await (await request.get('/api/tables/claims/records')).json()
  const receipt = asBruno.records[0].fields.receipt as Record<string, unknown>
  const links = [receipt['url'], receipt['signedUrl']].filter(
    (link): link is string => typeof link === 'string'
  )

  // THEN: none of them serves the file to him, and neither does the files API
  for (const link of links) {
    expect((await request.get(link)).status()).toBe(404)
  }
  expect((await request.get(`/api/buckets/receipts/files/${receiptKey}`)).status()).toBe(404)

  // AND: nor to a signed-out visitor
  await signOut()
  expect((await request.get(`/api/buckets/receipts/files/${receiptKey}`)).status()).toBe(404)

  // AND (control): Anna reading the claim receives a signed link that works
  await signIn({ email: ANNA.email, password: ANNA.password })
  const asAnna = await (await request.get('/api/tables/claims/records')).json()
  const link = asAnna.records[0].fields.receipt.signedUrl as string
  expect(link).toContain('token=')
  const fetched = await fetch(link)
  expect(fetched.status).toBe(200)
  expect(await fetched.text()).toBe('%PDF-1.7 dejeuner client, 64,00 EUR')
}

/** APP-BUCKETS-PERM-042, shared by its @spec test and the regression. */
const expectRefusedUploadSaysNothingOfStoredPath = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  createAuthenticatedAdmin,
  signIn,
  signOut,
}: Pick<
  FileRuleFixtures,
  | 'startServerWithSchema'
  | 'request'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedAdmin'
  | 'signIn'
  | 'signOut'
>): Promise<void> => {
  // GIVEN: a receipts bucket where each member files and signs only under her
  // own folder and downloads only what she uploaded, and Anna's taxi receipt
  // stored in hers
  await startServerWithSchema({
    name: 'expense-claims-stored-paths',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'receipts',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          signUpload: 'authenticated',
          fileRules: {
            upload: { when: { field: 'folder', operator: 'eq', value: '$currentUser.id' } },
            download: { when: OWN_FILES },
          },
        },
      },
    ],
  })
  const anna = await createAuthenticatedMember(ANNA)
  const stored = `${anna.user.id}/2026-11-taxi-lyon.pdf`
  const empty = `${anna.user.id}/2026-11-nothing-yet.pdf`
  await storedKey(
    request,
    'receipts',
    { name: '2026-11-taxi-lyon.pdf', text: '%PDF-1.7 taxi Lyon, Anna Keller' },
    stored
  )

  // WHEN: Bruno uploads at the stored path and at an empty path of her folder
  await signOut()
  const bruno = await createAuthenticatedMember(BRUNO)
  const atStored = await postFile(
    request,
    'receipts',
    { name: 'x.pdf', text: '%PDF-1.7 x' },
    stored
  )
  const atEmpty = await postFile(request, 'receipts', { name: 'x.pdf', text: '%PDF-1.7 x' }, empty)

  // THEN: both are refused alike, with 404, never with 409
  expect(atEmpty.status()).toBe(404)
  expect(atStored.status()).toBe(404)
  expect(await atStored.text()).toBe(await atEmpty.text())

  // WHEN: he asks an upload link for each path
  const linkStored = await request.post('/api/buckets/receipts/sign', {
    data: { path: stored, operation: 'upload' },
  })
  const linkEmpty = await request.post('/api/buckets/receipts/sign', {
    data: { path: empty, operation: 'upload' },
  })

  // THEN: neither is minted, and the two answers are alike
  expect(linkEmpty.status()).toBe(404)
  expect(linkStored.status()).toBe(404)
  expect(await linkStored.text()).toBe(await linkEmpty.text())

  // WHEN: he asks both in one batch
  const batch = await request.post('/api/buckets/receipts/sign/batch', {
    data: {
      files: [
        { path: stored, operation: 'upload' },
        { path: empty, operation: 'upload' },
      ],
    },
  })
  expect(batch.status()).toBe(200)
  const { results } = (await batch.json()) as { readonly results: readonly unknown[] }

  // THEN: each entry is not_found, never conflict
  expect(results).toEqual([
    { path: stored, error: 'not_found' },
    { path: empty, error: 'not_found' },
  ])

  // GIVEN: an administrator, whom no condition narrows, files an audit notice in
  // Bruno's folder. Its key spells `ô` as one code point (U+00F4, NFC); the
  // spelling below writes it `o` + U+0302 (NFD). Two Unicode forms of one key
  // are one file on every store, while two letter cases are one only where the
  // store ignores case, so the criterion holds on every provider
  await signOut()
  await createAuthenticatedAdmin({ email: 'controller@claims.example' })
  await storedKey(
    request,
    'receipts',
    {
      name: 'avis-contr\u00f4le.pdf',
      text: '%PDF-1.7 avis de contr\u00f4le, note de frais 2026-11',
    },
    `${bruno.user.id}/avis-contr\u00f4le.pdf`
  )

  // WHEN: Bruno, whom the upload condition admits in his own folder, uploads at
  // the other Unicode form of that notice's key, which his download condition hides
  await signOut()
  await signIn({ email: BRUNO.email, password: BRUNO.password })
  const atSpelling = await postFile(
    request,
    'receipts',
    { name: 'avis-contro\u0302le.pdf', text: '%PDF-1.7 x' },
    `${bruno.user.id}/avis-contro\u0302le.pdf`
  )

  // THEN: he is answered as a refused upload, never with the 409 of a taken spelling.
  // This door and the two below are soft, so one run reports each door still answering 409
  expect.soft(atSpelling.status()).toBe(404)
  expect.soft(await atSpelling.text()).toBe(await atEmpty.text())

  // WHEN: he asks an upload link, and a batch of two upload entries, at that
  // notice's own key and at its other Unicode form
  const notice = `${bruno.user.id}/avis-contr\u00f4le.pdf`
  const noticeSpelling = `${bruno.user.id}/avis-contro\u0302le.pdf`
  const linkNotice = await request.post('/api/buckets/receipts/sign', {
    data: { path: notice, operation: 'upload' },
  })
  const linkNoticeSpelling = await request.post('/api/buckets/receipts/sign', {
    data: { path: noticeSpelling, operation: 'upload' },
  })
  const noticeBatch = await request.post('/api/buckets/receipts/sign/batch', {
    data: {
      files: [
        { path: notice, operation: 'upload' },
        { path: noticeSpelling, operation: 'upload' },
      ],
    },
  })

  // THEN: each is refused as a link the upload condition refuses, 404 with the
  // same body and not_found for each entry, never 409 or conflict
  expect.soft(linkNotice.status()).toBe(404)
  expect.soft(await linkNotice.text()).toBe(await linkEmpty.text())
  expect.soft(linkNoticeSpelling.status()).toBe(404)
  expect.soft(await linkNoticeSpelling.text()).toBe(await linkEmpty.text())
  expect(noticeBatch.status()).toBe(200)
  const { results: noticeResults } = (await noticeBatch.json()) as {
    readonly results: readonly unknown[]
  }
  expect.soft(noticeResults).toEqual([
    { path: notice, error: 'not_found' },
    { path: noticeSpelling, error: 'not_found' },
  ])

  // AND (control): Anna stores a receipt whose key spells `é` as one code point
  // (U+00E9), then uploads at its other Unicode form (`e` + U+0301): her
  // download condition admits her to her own file, so she gets the 409 of a taken spelling
  await signOut()
  await signIn({ email: ANNA.email, password: ANNA.password })
  const cafe = `${anna.user.id}/2026-11-caf\u00e9-client.pdf`
  const cafeSpelling = `${anna.user.id}/2026-11-cafe\u0301-client.pdf`
  await storedKey(
    request,
    'receipts',
    { name: '2026-11-caf\u00e9-client.pdf', text: '%PDF-1.7 caf\u00e9 client, 7,80 EUR' },
    cafe
  )
  const ownSpelling = await postFile(
    request,
    'receipts',
    { name: '2026-11-cafe\u0301-client.pdf', text: '%PDF-1.7 x' },
    cafeSpelling
  )
  expect(ownSpelling.status()).toBe(409)

  // AND (control): an upload link and a batch entry at her receipt's key and at
  // its other Unicode form get the released 409 and conflict
  const ownLink = await request.post('/api/buckets/receipts/sign', {
    data: { path: cafe, operation: 'upload' },
  })
  const ownLinkSpelling = await request.post('/api/buckets/receipts/sign', {
    data: { path: cafeSpelling, operation: 'upload' },
  })
  expect(ownLink.status()).toBe(409)
  expect(ownLinkSpelling.status()).toBe(409)
  const ownBatch = await request.post('/api/buckets/receipts/sign/batch', {
    data: {
      files: [
        { path: cafe, operation: 'upload' },
        { path: cafeSpelling, operation: 'upload' },
      ],
    },
  })
  expect(ownBatch.status()).toBe(200)
  const { results: ownResults } = (await ownBatch.json()) as {
    readonly results: readonly unknown[]
  }
  expect(ownResults).toEqual([
    { path: cafe, error: 'conflict' },
    { path: cafeSpelling, error: 'conflict' },
  ])
}

/** APP-BUCKETS-PERM-043, shared by its @spec test and the regression. */
const expectOverwriteAnswersToDeleteCondition = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  signIn,
  signOut,
}: Pick<
  FileRuleFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedMember' | 'signIn' | 'signOut'
>): Promise<void> => {
  // GIVEN: a studio drive where every member stores PDFs and pictures at a key
  // of her choice, and deletes only the files she uploaded
  await startServerWithSchema({
    name: 'studio-shared-drive-replace',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'shared-drive',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          delete: 'authenticated',
          fileRules: {
            upload: {
              when: { field: 'mimeType', operator: 'in', value: ['application/pdf', 'image/png'] },
            },
            delete: { when: OWN_FILES },
          },
        },
      },
    ],
  })

  // AND: Anna's brief for the Brasserie Lumière at a key of her choice
  await createAuthenticatedMember(ANNA)
  await storedKey(
    request,
    'shared-drive',
    { name: 'brief.pdf', text: '%PDF-1.7 brief Brasserie Lumiere, v1' },
    'briefs/brasserie-lumiere.pdf'
  )

  // WHEN: Bruno uploads another PDF at the same key, and an HTML page at a new one
  await signOut()
  await createAuthenticatedMember(BRUNO)
  const replace = await postFile(
    request,
    'shared-drive',
    { name: 'brief.pdf', text: '%PDF-1.7 brief remplace par Bruno' },
    'briefs/brasserie-lumiere.pdf'
  )
  const refusedType = await postFile(
    request,
    'shared-drive',
    { name: 'brief.html', text: '<p>brief</p>', mimeType: 'text/html' },
    'briefs/brasserie-lumiere.html'
  )

  // THEN: the replace is refused as an upload the bucket refuses
  expect(refusedType.status()).toBe(404)
  expect(replace.status()).toBe(404)
  expect(await replace.text()).toBe(await refusedType.text())

  // AND: Anna's brief keeps its bytes
  const survivor = await request.get('/api/buckets/shared-drive/files/briefs/brasserie-lumiere.pdf')
  expect(survivor.status()).toBe(200)
  expect(await survivor.text()).toBe('%PDF-1.7 brief Brasserie Lumiere, v1')

  // AND (control): Anna replaces her own brief
  await signOut()
  await signIn({ email: ANNA.email, password: ANNA.password })
  const ownReplace = await postFile(
    request,
    'shared-drive',
    { name: 'brief.pdf', text: '%PDF-1.7 brief Brasserie Lumiere, v2' },
    'briefs/brasserie-lumiere.pdf'
  )
  expect(ownReplace.status()).toBe(201)
  const replaced = await request.get('/api/buckets/shared-drive/files/briefs/brasserie-lumiere.pdf')
  expect(await replaced.text()).toBe('%PDF-1.7 brief Brasserie Lumiere, v2')
}

/** APP-BUCKETS-PERM-044, shared by its @spec test and the regression. */
const expectUploadLinkBindsJudgedType = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
}: Pick<
  FileRuleFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedMember'
>): Promise<void> => {
  // GIVEN: a receipts bucket that takes PDFs only, written as an upload
  // condition, whose members sign their own upload links
  await startServerWithSchema({
    name: 'expense-claims-link-types',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'receipts',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          signUpload: 'authenticated',
          fileRules: {
            upload: { when: { field: 'mimeType', operator: 'eq', value: 'application/pdf' } },
          },
        },
      },
    ],
  })
  await createAuthenticatedMember(BRUNO)

  // WHEN: Bruno asks a link for a PDF path, then sends an HTML page through it
  const minted = await request.post('/api/buckets/receipts/sign', {
    data: { path: '2026-11/taxi-lyon.pdf', operation: 'upload' },
  })
  expect(minted.status()).toBe(200)
  const { signedUrl } = (await minted.json()) as { readonly signedUrl: string }
  const html = await request.put(signedUrl, {
    data: '<html><body>not a receipt</body></html>',
    headers: { 'Content-Type': 'text/html' },
  })

  // THEN: the link refuses the type it was not judged on, and nothing is stored
  expect(html.status()).toBe(400)
  expect((await request.get('/api/buckets/receipts/files/2026-11/taxi-lyon.pdf')).status()).toBe(
    404
  )

  // AND (control): a link for the same path takes the PDF it was judged on
  const again = await request.post('/api/buckets/receipts/sign', {
    data: { path: '2026-11/taxi-lyon.pdf', operation: 'upload' },
  })
  expect(again.status()).toBe(200)
  const { signedUrl: pdfUrl } = (await again.json()) as { readonly signedUrl: string }
  const pdf = await request.put(pdfUrl, {
    data: '%PDF-1.7 taxi Lyon, 38,50 EUR',
    headers: { 'Content-Type': 'application/pdf' },
  })
  expect(pdf.status()).toBe(200)
  const stored = await request.get('/api/buckets/receipts/files/2026-11/taxi-lyon.pdf')
  expect(stored.status()).toBe(200)
  expect(await stored.text()).toBe('%PDF-1.7 taxi Lyon, 38,50 EUR')

  // WHEN: he asks a link that declares an HTML type for a PDF path
  const declared = await request.post('/api/buckets/receipts/sign', {
    data: { path: '2026-11/notes.pdf', operation: 'upload', contentType: 'text/html' },
  })

  // THEN: the condition is judged on the declared type, so none is minted
  expect(declared.status()).toBe(404)
}

/** A config's validation output, refused or not. */
const validated = async (
  yaml: string
): Promise<{ readonly exitCode: number | null; readonly text: string }> => {
  const path = await createTempConfigFile(yaml, 'yaml')
  try {
    const run = await captureCliCommand('validate', [path])
    return { exitCode: run.exitCode, text: `${run.stdout}\n${run.stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** APP-BUCKETS-PERM-045, shared by its @spec test and the regression. */
const expectConditionReferencesValidated = async (): Promise<void> => {
  // GIVEN: receipts conditions naming $currentUser.id in the wrong letter case, the
  // active scope, the assignments of a table the app does not declare, eq
  // against the assignments of one it does, an undeclared role and an
  // undeclared attribute; and an app with no auth whose drop box names the
  // signed-in person
  // WHEN: each is validated
  const misspelled = await validated(
    receiptsWithClaims('{ field: uploadedBy, operator: eq, value: $currentUser.ID }')
  )
  const activeScope = await validated(
    receiptsWithClaims('{ field: folder, operator: eq, value: $currentUser.activeAssignment }')
  )
  const undeclaredTable = await validated(
    receiptsWithClaims('{ field: folder, operator: in, value: $currentUser.assignments.projects }')
  )
  const eqAgainstList = await validated(
    receiptsWithClaims('{ field: folder, operator: eq, value: $currentUser.assignments.claims }')
  )
  const undeclaredRole = await validated(
    receiptsConfig([
      'download:',
      '  when: { field: uploadedBy, operator: eq, value: $currentUser.id }',
      '  exemptRoles: [auditor]',
    ])
  )
  const undeclaredAttribute = await validated(
    receiptsConfig([
      'download:',
      '  when: { field: folder, operator: eq, value: $currentUser.attributes.cost_centre }',
    ])
  )
  const signedInOnNoAuth = await validated(
    openDropBox('{ field: uploadedBy, operator: eq, value: $currentUser.id }')
  )
  const literalOnNoAuth = await validated(
    openDropBox('{ field: mimeType, operator: in, value: [application/pdf, image/jpeg] }')
  )
  const inAgainstList = await validated(
    receiptsWithClaims('{ field: folder, operator: in, value: $currentUser.assignments.claims }')
  )

  // THEN: the misspelling is refused with the spelling to write instead
  expect(misspelled.exitCode).not.toBe(0)
  expect(misspelled.text).toContain('bucket "receipts": the download file condition compares')
  expect(misspelled.text).toContain('Write `$currentUser.id` instead')

  // AND: the active scope is refused
  expect(activeScope.exitCode).not.toBe(0)
  expect(activeScope.text).toContain('fileRules.download names $currentUser.activeAssignment')

  // AND: the assignments of a table the app does not declare are refused, naming it
  expect(undeclaredTable.exitCode).not.toBe(0)
  expect(undeclaredTable.text).toContain(
    'reads $currentUser.assignments.projects, but the app declares no table "projects"'
  )

  // AND: eq against a list of assignments is refused, pointing at in
  expect(eqAgainstList.exitCode).not.toBe(0)
  expect(eqAgainstList.text).toContain(
    'compares folder with eq against $currentUser.assignments.claims, which holds a list'
  )

  // AND: an undeclared role and an undeclared attribute are refused
  expect(undeclaredRole.exitCode).not.toBe(0)
  expect(undeclaredRole.text).toContain(
    'exemptRoles names "auditor", a role the app does not declare'
  )
  expect(undeclaredAttribute.exitCode).not.toBe(0)
  expect(undeclaredAttribute.text).toContain(
    'reads $currentUser.attributes.cost_centre, an attribute auth.attributes does not declare'
  )

  // AND: on an app with no auth, a condition naming the signed-in person is refused
  expect(signedInOnNoAuth.exitCode).not.toBe(0)
  expect(signedInOnNoAuth.text).toContain(
    'fileRules.upload names $currentUser, but the app has no auth block'
  )

  // AND (control): a literal condition there, and in against a declared table's assignments, validate
  expect(literalOnNoAuth.exitCode).toBe(0)
  expect(inAgainstList.exitCode).toBe(0)
}

/** APP-BUCKETS-PERM-046, shared by its @spec test and the regression. */
const expectListingAgreesWithDownloadOnGroups = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  createAuthenticatedViewer,
  signIn,
  signOut,
  storage,
}: Pick<
  FileRuleFixtures,
  | 'startServerWithSchema'
  | 'request'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedViewer'
  | 'signIn'
  | 'signOut'
  | 'storage'
>): Promise<void> => {
  // GIVEN: an office library whose readers (viewers) see their own files, the
  // PDF handbooks and the fire-drill notice, never a draft; staff (members)
  // see everything
  await startServerWithSchema({
    name: 'office-library',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'library',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          fileRules: {
            download: {
              when: {
                logic: 'and',
                conditions: [
                  {
                    logic: 'or',
                    conditions: [
                      OWN_FILES,
                      {
                        logic: 'and',
                        conditions: [
                          { field: 'folder', operator: 'eq', value: 'handbooks' },
                          { field: 'mimeType', operator: 'in', value: ['application/pdf'] },
                        ],
                      },
                      { field: 'key', operator: 'eq', value: 'notices/fire-drill-2026.txt' },
                    ],
                  },
                  { field: 'folder', operator: 'neq', value: 'drafts' },
                ],
              },
              exemptRoles: ['member'],
            },
          },
        },
      },
    ],
  })

  // AND: four files the office stored itself, with no uploader
  await storage.uploadFile(
    'handbooks/staff-handbook-2026.pdf',
    '%PDF-1.7 livret 2026',
    'application/pdf',
    'library'
  )
  await storage.uploadFile(
    'handbooks/staff-handbook-2026.docx',
    'livret 2026, version Word',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'library'
  )
  await storage.uploadFile(
    'notices/fire-drill-2026.txt',
    'Exercice incendie le 4 decembre',
    'text/plain',
    'library'
  )
  await storage.uploadFile(
    'notices/parking-2026.txt',
    'Parking ferme le 12 decembre',
    'text/plain',
    'library'
  )

  // AND: Bruno's memo, then Anna's memo, her draft and a photo with no folder
  await createAuthenticatedViewer(BRUNO)
  const brunoMemo = await storedKey(
    request,
    'library',
    textFile('dentist.txt', 'RDV dentiste mardi'),
    'memos/2026-11-bruno-dentist.txt'
  )
  await signOut()
  await createAuthenticatedViewer(ANNA)
  const annaMemo = await storedKey(
    request,
    'library',
    textFile('lunch.txt', 'Dejeuner equipe vendredi'),
    'memos/2026-11-team-lunch.txt'
  )
  const annaDraft = await storedKey(
    request,
    'library',
    textFile('memo.txt', 'Brouillon: budget 2027'),
    'drafts/2026-11-memo.txt'
  )
  const annaPhoto = await storedKey(request, 'library', {
    name: 'team-photo.png',
    text: 'photo equipe',
    mimeType: 'image/png',
  })
  const every = [
    'handbooks/staff-handbook-2026.pdf',
    'handbooks/staff-handbook-2026.docx',
    'notices/fire-drill-2026.txt',
    'notices/parking-2026.txt',
    brunoMemo,
    annaMemo,
    annaDraft,
    annaPhoto,
  ]

  // WHEN: Anna lists the library
  const listed = await request.get('/api/buckets/library/files')
  expect(listed.status()).toBe(200)
  const page = (await listed.json()) as { readonly items: readonly { readonly key: string }[] }
  const keys = page.items.map((item) => item.key).toSorted()

  // THEN: she sees her memo, the PDF handbook and the fire-drill notice, and nothing else
  expect(keys).toEqual(
    [annaMemo, 'handbooks/staff-handbook-2026.pdf', 'notices/fire-drill-2026.txt'].toSorted()
  )

  // AND: the download agrees file by file: what is listed downloads, what is not answers 404
  for (const key of every) {
    const status = (await request.get(`/api/buckets/library/files/${key}`)).status()
    expect(status).toBe(keys.includes(key) ? 200 : 404)
  }

  // AND: a member, whom the condition exempts, lists all eight
  await signOut()
  await createAuthenticatedMember({
    email: 'emma@office.example',
    password: 'ClaimsPass123!',
    name: 'Emma Petit',
  })
  const staff = (await (await request.get('/api/buckets/library/files')).json()) as typeof page
  expect(staff.items.map((item) => item.key).toSorted()).toEqual(every.toSorted())

  // AND (control): Anna signs back in and still lists her three
  await signOut()
  await signIn({ email: ANNA.email, password: ANNA.password })
  const again = (await (await request.get('/api/buckets/library/files')).json()) as typeof page
  expect(again.items).toHaveLength(3)
}

/** A record read with `expand`, as the records API answers it. */
interface ExpandedRecord {
  readonly id: string | number
  readonly fields: Record<string, unknown>
  readonly _expanded?: Record<string, unknown>
}

/** APP-BUCKETS-PERM-047, shared by its @spec test and the regression. */
const expectEmbeddedRecordGetsNoHiddenLink = async ({
  startServerWithSchema,
  request,
  createAuthenticatedMember,
  signIn,
  signOut,
}: Pick<
  FileRuleFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedMember' | 'signIn' | 'signOut'
>): Promise<void> => {
  // GIVEN: business trips every member reads, each linking the expense claim
  // it was filed under, whose receipt sits in a bucket narrowed to its uploader
  await startServerWithSchema({
    name: 'expense-trips-embedded',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'receipts',
        permissions: {
          upload: 'authenticated',
          download: 'authenticated',
          fileRules: { download: { when: OWN_FILES } },
        },
      },
    ],
    tables: [
      {
        id: 1,
        name: 'claims',
        permissions: { read: 'authenticated', create: 'authenticated' },
        fields: [
          { id: 1, name: 'label', type: 'single-line-text' },
          { id: 2, name: 'receipt', type: 'single-attachment', bucket: 'receipts' },
        ],
      },
      {
        id: 2,
        name: 'trips',
        permissions: { read: 'authenticated', create: 'authenticated' },
        fields: [
          { id: 1, name: 'destination', type: 'single-line-text' },
          {
            id: 2,
            name: 'claim',
            type: 'relationship',
            relatedTable: 'claims',
            relationType: 'many-to-one',
          },
        ],
      },
    ],
  })

  // AND: Anna's trip to Lyon, linking her claim and its receipt
  await createAuthenticatedMember(ANNA)
  const key = await storedKey(request, 'receipts', {
    name: '2026-11-train-lyon.pdf',
    text: '%PDF-1.7 train Paris-Lyon, 64,20 EUR',
  })
  const claim = await request.post('/api/tables/claims/records', {
    data: { label: 'Train Paris-Lyon, client visit', receipt: key },
  })
  expect(claim.status()).toBe(201)
  const claimId = String((await claim.json()).id)
  const trip = await request.post('/api/tables/trips/records', {
    data: { destination: 'Lyon, Atelier Nord workshop', claim: claimId },
  })
  expect(trip.status()).toBe(201)
  const tripId = String((await trip.json()).id)

  /** The claim embedded in the trip, through the list read and the single-record read. */
  const embeddedClaims = async (): Promise<readonly ExpandedRecord[]> => {
    const listed = await request.get('/api/tables/trips/records', {
      params: { expand: 'claim' },
    })
    expect(listed.status()).toBe(200)
    const { records } = (await listed.json()) as { readonly records: readonly ExpandedRecord[] }
    expect(records).toHaveLength(1)
    const single = await request.get(`/api/tables/trips/records/${tripId}`, {
      params: { expand: 'claim' },
    })
    expect(single.status()).toBe(200)
    const read = (await single.json()) as ExpandedRecord
    return [records[0]?._expanded?.['claim'], read._expanded?.['claim']] as ExpandedRecord[]
  }

  // WHEN: Bruno, who may read the trip and the claim but not the receipt, reads
  // the trip with its claim embedded
  await signOut()
  await createAuthenticatedMember(BRUNO)
  const asBruno = await embeddedClaims()

  // THEN: on both reads the claim itself is embedded, but its receipt carries
  // neither a signed link nor a direct address
  for (const embedded of asBruno) {
    expect(embedded, 'the claim is embedded').toBeDefined()
    expect(String(embedded.id)).toBe(claimId)
    expect(embedded.fields['label']).toBe('Train Paris-Lyon, client visit')
    const receipt = embedded.fields['receipt'] as Record<string, unknown>
    expect(receipt).toBeDefined()
    expect(receipt['signedUrl']).toBeUndefined()
    expect(receipt['signedUrlExpiresAt']).toBeUndefined()
    expect(receipt['url']).toBeUndefined()
    expect(JSON.stringify(embedded)).not.toContain('token=')
  }

  // AND (control): Anna, whose receipt it is, reads a working link on both reads
  await signOut()
  await signIn({ email: ANNA.email, password: ANNA.password })
  for (const embedded of await embeddedClaims()) {
    const link = (embedded.fields['receipt'] as Record<string, unknown>)['signedUrl'] as string
    expect(link).toContain('token=')
    const fetched = await fetch(link)
    expect(fetched.status).toBe(200)
    expect(await fetched.text()).toBe('%PDF-1.7 train Paris-Lyon, 64,20 EUR')
  }
}

test.describe('US-BUCKETS-CORE-OPERATIONS-003: Bucket Permission Enforcement', () => {
  // ── Per-bucket permission enforcement (APP-BUCKETS-PERM-*) ───────────────
  //
  // Every bucket below is DECLARED in `buckets[]` on purpose. An undeclared
  // name falls through `resolveUploadBucket` to an implicit `{ name: 'default' }`
  // that carries NO permissions, so every cell would silently land in the
  // "not declared" branch and the whole family would be green theatre.
  //
  // `auth.roles` is deliberately NOT declared: `validateAllRoleReferences`
  // only cross-checks role NAMES when it is, and PERM-012 needs the custom
  // role `editor` to boot (same arrangement as APP-BUCKETS-BUCKET-008).

  test(
    'APP-BUCKETS-PERM-001: public: true does not grant anonymous upload when the app configures auth',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: an auth-enabled app whose bucket is public and declares no permissions
      await startServerWithSchema({
        name: 'public-write-closure-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'gallery', public: true }],
      })

      // WHEN: an unauthenticated caller uploads into the public bucket
      const resp = await request.post('/api/buckets/gallery/files', {
        multipart: {
          file: {
            name: 'anon-upload.png',
            mimeType: 'image/png',
            buffer: Buffer.from('bytes written by nobody'),
          },
        },
      })

      // THEN: the write is refused — `public` grants reads, never writes
      expect(resp.status()).toBe(401)

      // AND: nothing reached the backend
      const files = await storage.listFiles()
      expect(files.some((f) => f.key.includes('anon-upload.png'))).toBe(false)
    }
  )

  test(
    'APP-BUCKETS-PERM-002: public: true does not grant anonymous delete when the app configures auth',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, signOut, storage }) => {
      // GIVEN: an auth-enabled app with a public bucket holding a file that was
      // uploaded THROUGH THE API. Seeding with `storage.uploadFile` would not
      // do: `StorageService.delete` resolves the key against the
      // `system.file_storage_metadata` catalog first, and a file written
      // straight into the backend has no catalog row — so the delete would 404
      // as "not found" and this test would pass without the gate existing.
      await startServerWithSchema({
        name: 'public-delete-closure-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'gallery', public: true }],
      })
      await createAuthenticatedAdmin()
      const seed = await request.post('/api/buckets/gallery/files', {
        multipart: {
          file: {
            name: 'gallery-photo.png',
            mimeType: 'image/png',
            buffer: Buffer.from('irreplaceable'),
          },
        },
      })
      expect(seed.status()).toBe(201)
      const { key } = await seed.json()

      // AND: that session is ended, so the request below is genuinely anonymous
      await signOut()

      // WHEN: an unauthenticated caller deletes the file
      const resp = await request.delete(`/api/buckets/gallery/files/${key}`)

      // THEN: the delete is refused
      expect(resp.status()).toBe(401)

      // AND: the bytes survive
      await storage.assertFileExists(key)
      const survivor = await storage.getFile(key)
      expect(survivor.content.toString()).toBe('irreplaceable')
    }
  )

  test(
    'APP-BUCKETS-PERM-003: public: true still serves anonymous reads after the write gate closes',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: the same auth-enabled app and public bucket as PERM-001 / PERM-002
      await startServerWithSchema({
        name: 'public-read-control-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'gallery', public: true }],
      })
      await storage.uploadFile('brand-logo.png', Buffer.from('logo bytes'), 'image/png', 'gallery')

      // WHEN: an unauthenticated caller downloads the file
      const resp = await request.get('/api/buckets/gallery/files/brand-logo.png')

      // THEN: the read succeeds — closing anonymous WRITES must not close reads.
      // Without this control, an implementation that simply 401s every
      // anonymous request to a public bucket would satisfy PERM-001 and -002.
      expect(resp.status()).toBe(200)
      expect(await resp.text()).toBe('logo bytes')
    }
  )

  test(
    'APP-BUCKETS-PERM-004: a role listed in permissions.upload can upload',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      // GIVEN: a bucket restricting uploads to the admin role
      await startServerWithSchema({
        name: 'upload-rbac-allow-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'contracts', permissions: { upload: ['admin'] } }],
      })
      await createAuthenticatedAdmin()

      // WHEN: an admin uploads
      const resp = await request.post('/api/buckets/contracts/files', {
        multipart: {
          file: {
            name: 'q3-contract.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('signed contract'),
          },
        },
      })

      // THEN: the upload succeeds and the bytes land in the backend
      expect(resp.status()).toBe(201)
      const { key } = await resp.json()
      await storage.assertFileExists(key)
      const stored = await storage.getFile(key)
      expect(stored.content.toString()).toBe('signed contract')
    }
  )

  test(
    'APP-BUCKETS-PERM-005: a role absent from permissions.upload is refused with 404',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, storage }) => {
      // GIVEN: the same admin-only upload bucket, and an authenticated MEMBER.
      // `createAuthenticatedMember` is used rather than `createAuthenticatedUser`
      // so the role is pinned in the database — a user whose role happened to
      // resolve to admin would make this cell pass for the wrong reason.
      await startServerWithSchema({
        name: 'upload-rbac-deny-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'contracts', permissions: { upload: ['admin'] } }],
      })
      await createAuthenticatedMember()

      // WHEN: the member uploads
      const resp = await request.post('/api/buckets/contracts/files', {
        multipart: {
          file: {
            name: 'member-contract.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('should never be stored'),
          },
        },
      })

      // THEN: 404, not 403 — an authenticated caller must not learn that a
      // bucket they cannot write to exists (S1 anti-enumeration, mirroring the
      // signed-URL denial in APP-BUCKETS-SIGNED-URLS-043)
      expect(resp.status()).toBe(404)

      // AND: nothing was stored
      const files = await storage.listFiles()
      expect(files.some((f) => f.key.includes('member-contract.pdf'))).toBe(false)
    }
  )

  test(
    'APP-BUCKETS-PERM-006: permissions.upload set to authenticated admits any signed-in role',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, storage }) => {
      // GIVEN: a bucket admitting any authenticated caller
      await startServerWithSchema({
        name: 'upload-authenticated-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'shared-drive', permissions: { upload: 'authenticated' } }],
      })
      await createAuthenticatedMember()

      // WHEN: a member uploads
      const resp = await request.post('/api/buckets/shared-drive/files', {
        multipart: {
          file: {
            name: 'team-notes.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('shared notes'),
          },
        },
      })

      // THEN: the upload succeeds. Paired with PERM-005 this proves the denial
      // there came from the ROLE LIST and not from "any declaration blocks
      // non-admins" — the admin-only default that governs signing must NOT
      // leak onto the file endpoints.
      expect(resp.status()).toBe(201)
      const { key } = await resp.json()
      await storage.assertFileExists(key)
    }
  )

  test(
    'APP-BUCKETS-PERM-007: permissions.upload set to all admits an anonymous upload even when auth is configured',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: an auth-enabled app whose PRIVATE bucket explicitly opens uploads
      // to everyone — the public-dropbox pattern (a job-application form on an
      // app that also has an admin login)
      await startServerWithSchema({
        name: 'upload-all-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'applications', permissions: { upload: 'all' } }],
      })

      // WHEN: an unauthenticated visitor uploads
      const resp = await request.post('/api/buckets/applications/files', {
        multipart: {
          file: {
            name: 'cv.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('my resume'),
          },
        },
      })

      // THEN: the upload succeeds — `all` is documented as "everyone, including
      // unauthenticated users", and this explicit declaration is the replacement
      // for the implicit `public: true` write grant that PERM-001 closes
      expect(resp.status()).toBe(201)
      const { key } = await resp.json()
      await storage.assertFileExists(key)
      const stored = await storage.getFile(key)
      expect(stored.content.toString()).toBe('my resume')
    }
  )

  test(
    'APP-BUCKETS-PERM-008: a role absent from permissions.delete cannot delete',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, storage }) => {
      // GIVEN: a bucket where only admins may delete, holding a member-visible file
      await startServerWithSchema({
        name: 'delete-rbac-deny-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          {
            name: 'receipts',
            permissions: { upload: 'authenticated', delete: ['admin'] },
          },
        ],
      })
      await createAuthenticatedMember()
      const seed = await request.post('/api/buckets/receipts/files', {
        multipart: {
          file: {
            name: '2026-q3-receipt.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('expense proof'),
          },
        },
      })
      expect(seed.status()).toBe(201)
      const { key } = await seed.json()

      // WHEN: the member deletes the receipt they uploaded themselves
      const resp = await request.delete(`/api/buckets/receipts/files/${key}`)

      // THEN: refused with 404 (S1). The upload above is what makes this
      // meaningful — it proves the key resolves, so the 404 is a permission
      // decision and not the "no catalog row" not-found that a direct backend
      // seed would have produced.
      expect(resp.status()).toBe(404)

      // AND: the file survives. This is the promise the shipped `expenses`
      // template prints in its bucket config ("only admins can delete").
      await storage.assertFileExists(key)
    }
  )

  test(
    'APP-BUCKETS-PERM-009: a role listed in permissions.delete can delete',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      // GIVEN: the same admin-only delete bucket, holding a file
      await startServerWithSchema({
        name: 'delete-rbac-allow-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          {
            name: 'receipts',
            permissions: { upload: 'authenticated', delete: ['admin'] },
          },
        ],
      })
      await createAuthenticatedAdmin()
      const seed = await request.post('/api/buckets/receipts/files', {
        multipart: {
          file: {
            name: '2026-q4-receipt.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('expense proof'),
          },
        },
      })
      expect(seed.status()).toBe(201)
      const { key } = await seed.json()

      // WHEN: an admin deletes it
      const resp = await request.delete(`/api/buckets/receipts/files/${key}`)

      // THEN: the delete succeeds and the bytes are gone. Without this control,
      // PERM-008 would pass on an implementation that refuses every delete —
      // and, less obviously, on one that never resolves the key at all.
      expect(resp.status()).toBe(204)
      await storage.assertFileNotExists(key)
    }
  )

  test(
    'APP-BUCKETS-PERM-010: a role absent from permissions.download cannot read a private bucket file',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, storage }) => {
      // GIVEN: a PRIVATE bucket readable only by admins. The bucket must be
      // private: `public: true` short-circuits the read gate by design
      // (APP-BUCKETS-BUCKET-004), so a public bucket would make this vacuous.
      await startServerWithSchema({
        name: 'download-rbac-deny-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'payroll', permissions: { download: ['admin'] } }],
      })
      await createAuthenticatedMember()
      await storage.uploadFile('salaries.csv', Buffer.from('name,salary'), 'text/csv', 'payroll')

      // WHEN: a member downloads it
      const resp = await request.get('/api/buckets/payroll/files/salaries.csv')

      // THEN: 404 — reads deny with 404 on this endpoint whether the caller is
      // anonymous or merely unauthorised (APP-BUCKETS-BUCKET-005 sets the
      // anonymous half); the body must not leak
      expect(resp.status()).toBe(404)
      expect(await resp.text()).not.toContain('name,salary')
    }
  )

  test(
    'APP-BUCKETS-PERM-011: a role listed in permissions.download can read a private bucket file',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      // GIVEN: the same admin-only private bucket
      await startServerWithSchema({
        name: 'download-rbac-allow-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'payroll', permissions: { download: ['admin'] } }],
      })
      await createAuthenticatedAdmin()
      await storage.uploadFile('salaries.csv', Buffer.from('name,salary'), 'text/csv', 'payroll')

      // WHEN: an admin downloads it
      const resp = await request.get('/api/buckets/payroll/files/salaries.csv')

      // THEN: the content is served — PERM-010's 404 must be a permission
      // decision, not a broken private-bucket read path
      expect(resp.status()).toBe(200)
      expect(await resp.text()).toBe('name,salary')
    }
  )

  test(
    'APP-BUCKETS-PERM-012: admin overrides a role list that does not name admin',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      // GIVEN: a bucket whose upload list names `editor` only — admin is absent
      await startServerWithSchema({
        name: 'admin-override-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'cms-media', permissions: { upload: ['editor'] } }],
      })
      await createAuthenticatedAdmin()

      // WHEN: an admin uploads
      const resp = await request.post('/api/buckets/cms-media/files', {
        multipart: {
          file: {
            name: 'hero.jpg',
            mimeType: 'image/jpeg',
            buffer: Buffer.from('hero image'),
          },
        },
      })

      // THEN: the upload succeeds. PERM-004 cannot exercise this branch — admin
      // is in its list for the ordinary reason. The override is the same one
      // `canSign` applies (APP-BUCKETS-SIGNED-URLS-042).
      expect(resp.status()).toBe(201)
      const { key } = await resp.json()
      await storage.assertFileExists(key)
    }
  )

  test(
    'APP-BUCKETS-PERM-013: a bucket declaring no permissions keeps admitting any signed-in caller',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, storage }) => {
      // GIVEN: a private bucket with NO permissions block at all
      await startServerWithSchema({
        name: 'undeclared-permissions-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'scratch' }],
      })
      await createAuthenticatedMember()

      // WHEN: a member uploads
      const resp = await request.post('/api/buckets/scratch/files', {
        multipart: {
          file: {
            name: 'draft.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('work in progress'),
          },
        },
      })

      // THEN: the upload succeeds. An undeclared action must keep meaning
      // "session required" and must NOT inherit the admin-only default that
      // governs signing — that default would break every app that has never
      // written a `permissions` block, including APP-BUCKETS-CORE-001/006.
      expect(resp.status()).toBe(201)
      const { key } = await resp.json()
      await storage.assertFileExists(key)
    }
  )

  test(
    'APP-BUCKETS-PERM-014: without auth a declared bucket stays unwritable while the built-in system bucket does not',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: an app with NO auth block and one declared, private bucket
      await startServerWithSchema({
        name: 'no-auth-asymmetry-app',
        buckets: [{ name: 'vault' }],
      })

      // WHEN: an anonymous caller uploads into the declared bucket
      const declared = await request.post('/api/buckets/vault/files', {
        multipart: {
          file: {
            name: 'vault-item.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('should not land'),
          },
        },
      })

      // THEN: refused. A declared bucket is private unless it says otherwise,
      // even where no session system exists to satisfy the gate.
      expect(declared.status()).toBe(401)

      // WHEN: the same caller uploads into the IMPLICIT `default` bucket
      const implicit = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'form-attachment.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('anonymous form upload'),
          },
        },
      })

      // THEN: it succeeds — `resolveUploadBucket` gives the implicit bucket
      // `public: !app.auth`, which is what lets page-component file-upload
      // forms work on a no-auth app. The pair is the point: the implicit bucket takes a form
      // attachment, and a declared bucket in the same app stays private unless it says otherwise.
      expect(implicit.status()).toBe(201)
      const { key } = await implicit.json()
      await storage.assertFileExists(key)
    }
  )

  test(
    'APP-BUCKETS-PERM-015: without auth a declared bucket opens to anonymous upload via permissions.upload all',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: the same no-auth app, but the bucket declares the explicit grant
      await startServerWithSchema({
        name: 'no-auth-explicit-grant-app',
        buckets: [{ name: 'vault', permissions: { upload: 'all' } }],
      })

      // WHEN: an anonymous caller uploads
      const resp = await request.post('/api/buckets/vault/files', {
        multipart: {
          file: {
            name: 'vault-item.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('explicitly allowed'),
          },
        },
      })

      // THEN: it succeeds — the escape hatch out of PERM-014's asymmetry is the
      // SAME lever an auth-enabled app uses in PERM-007, so operators learn one
      // rule rather than two
      expect(resp.status()).toBe(201)
      const { key } = await resp.json()
      await storage.assertFileExists(key)
      const stored = await storage.getFile(key)
      expect(stored.content.toString()).toBe('explicitly allowed')
    }
  )

  // ── The built-in `system` bucket must not out-rank a declared one ────────
  //
  // PERM-013/-014/-015 above establish what the built-in `system` bucket is FOR: an app that never
  // wrote a `buckets[]` block still has somewhere to put a form attachment. PERM-016/-017 bound it:
  // a file is read or deleted only under the rules of the bucket it was stored in, whichever bucket
  // the request names. One declared bucket is enough to show it, which is why both apps below
  // declare exactly one.

  test(
    'APP-BUCKETS-PERM-016: the built-in system bucket confers no delete the declared buckets reserve to admin',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      storage,
    }) => {
      // GIVEN: an auth-enabled app declaring exactly ONE bucket, whose deletes
      // are reserved to `admin`. There is deliberately no public sibling: the bucket under test is
      // the built-in one, not another declared one (that is US-BUCKETS-CORE-OPERATIONS-004's
      // cross-bucket family).
      await startServerWithSchema({
        name: 'implicit-default-delete-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'invoices', permissions: { delete: ['admin'] } }],
      })

      // The object is seeded through the HTTP API, not `storage.uploadFile`:
      // the fixture writes straight to the backend and records no storage-catalog
      // row, and CONTROL 2 below needs a DELETE that genuinely succeeds.
      await createAuthenticatedAdmin({ email: 'implicit-delete-admin@example.com' })
      const seed = await request.post('/api/buckets/invoices/files', {
        multipart: {
          file: {
            name: 'q1-payroll.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('CONFIDENTIAL-Q1-PAYROLL-8834'),
          },
        },
      })
      expect(seed.status()).toBe(201)
      const { key } = await seed.json()

      // CONTROL 1 (positive): the object exists and its owning bucket serves it.
      // Without this the survival probes below would be indistinguishable from a
      // seeding failure — or from a route that 404s everything.
      await storage.assertFileExists(key)
      const beforeAttack = await request.get(`/api/buckets/invoices/files/${key}`)
      expect(beforeAttack.status()).toBe(200)
      expect(await beforeAttack.text()).toContain('CONFIDENTIAL-Q1-PAYROLL-8834')

      // WHEN: a plain member deletes it by naming `default` — a bucket this app
      // never declared. A storage key is not a secret: the upload response returns it.
      await signOut()
      await createAuthenticatedMember({ email: 'implicit-delete-member@example.com' })
      const phantomDelete = await request.delete(`/api/buckets/system/files/${key}`)

      // THEN: the object survives, asserted on the EFFECT through two independent
      // channels — the bytes at rest, and what the route will still serve. A status alone would not
      // tell a refusal from a delete that reported the file missing.
      await storage.assertFileExists(key)
      await signOut()
      await createAuthenticatedAdmin({ email: 'implicit-delete-verify@example.com' })
      const afterAttack = await request.get(`/api/buckets/invoices/files/${key}`)
      expect(afterAttack.status()).toBe(200)
      expect(await afterAttack.text()).toContain('CONFIDENTIAL-Q1-PAYROLL-8834')

      // AND: the refusal is a 404, never a 403 — a post-authentication role
      // denial must not confirm that the bucket or the object exists (S1).
      expect(phantomDelete.status()).toBe(404)

      // CONTROL 2: the delete route WORKS on this very object when an admin
      // names the OWNING bucket. Same key, same route, two bucket names,
      // opposite outcomes — which is the tightest available demonstration that
      // the survival above is a permission decision and not a broken route.
      const legitimateDelete = await request.delete(`/api/buckets/invoices/files/${key}`)
      expect(legitimateDelete.status()).toBe(204)
      await storage.assertFileNotExists(key)
      const afterDelete = await request.get(`/api/buckets/invoices/files/${key}`)
      expect(afterDelete.status()).toBe(404)
    }
  )

  test(
    'APP-BUCKETS-PERM-017: the built-in system bucket confers no read the declared buckets reserve to admin',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: the same single-bucket shape, restricting READS to `admin`.
      await startServerWithSchema({
        name: 'implicit-default-read-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'ledger', permissions: { download: ['admin'] } }],
      })
      await createAuthenticatedAdmin({ email: 'implicit-read-admin@example.com' })
      const seed = await request.post('/api/buckets/ledger/files', {
        multipart: {
          file: {
            name: 'general-ledger.csv',
            mimeType: 'text/csv',
            buffer: Buffer.from('account,balance\nRESTRICTED-LEDGER-4471,912000'),
          },
        },
      })
      expect(seed.status()).toBe(201)
      const { key } = await seed.json()

      // CONTROL 1 (positive): the owning bucket serves the object to an admin,
      // so an absence below is a refusal rather than a missing object.
      const asAdmin = await request.get(`/api/buckets/ledger/files/${key}`)
      expect(asAdmin.status()).toBe(200)
      expect(await asAdmin.text()).toContain('RESTRICTED-LEDGER-4471')

      // CONTROL 2 (negative): the declared permission bites when the member
      // names the CORRECT bucket. This is what isolates the variable under test
      // to the bucket NAME alone — without it, a refusal below could just mean the member may not
      // read the object at all.
      await signOut()
      await createAuthenticatedMember({ email: 'implicit-read-member@example.com' })
      const ownBucket = await request.get(`/api/buckets/ledger/files/${key}`)
      expect(ownBucket.status()).toBe(404)
      expect(await ownBucket.text()).not.toContain('RESTRICTED-LEDGER-4471')

      // WHEN: the same member changes nothing but the bucket name, to one the
      // app never declared.
      const phantomBucket = await request.get(`/api/buckets/system/files/${key}`)

      // THEN: the bytes are not served, and the refusal keeps the 404 the
      // anti-enumeration contract requires on this endpoint.
      expect(await phantomBucket.text()).not.toContain('RESTRICTED-LEDGER-4471')
      expect(phantomBucket.status()).toBe(404)
    }
  )

  // ── Object ownership in a bucket declaring no permissions (DEC-284) ─────
  //
  // A bucket that declares no `permissions` keeps admitting any signed-in
  // caller to UPLOAD (`-013`, `-021`), but a delete or an overwrite of an object needs its uploader
  // or an admin. Anna and Bruno are two members of a small studio sharing the `attachments` bucket;
  // nothing in the config separates them, so only the recorded uploader can.

  test(
    'APP-BUCKETS-PERM-018: a member cannot delete an object another member uploaded to a bucket declaring no permissions, and is answered exactly as for a key that does not exist',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signIn, signOut }) => {
      // GIVEN: a studio sharing one bucket that declares no permissions, and
      // Anna's invoice in it
      await startServerWithSchema({
        name: 'studio-shared-attachments',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'attachments' }],
      })
      await createAuthenticatedMember({
        email: 'anna@studio.example',
        password: 'StudioPass123!',
        name: 'Anna Keller',
      })
      const upload = await request.post('/api/buckets/attachments/files', {
        multipart: {
          file: {
            name: 'invoice-2026-0412.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 invoice 2026-0412, Keller Studio, 1 284,60 EUR'),
          },
        },
      })
      expect(upload.status()).toBe(201)
      const { key } = await upload.json()

      // AND: Bruno, another member, signed in
      await signOut()
      await createAuthenticatedMember({
        email: 'bruno@studio.example',
        password: 'StudioPass123!',
        name: 'Bruno Vidal',
      })

      // WHEN: Bruno deletes Anna's invoice by its key, and a key nobody uploaded
      const attack = await request.delete(`/api/buckets/attachments/files/${key}`)
      const unknown = await request.delete(
        '/api/buckets/attachments/files/3f1c2b7a-9d4e-4c61-8a52-0b6e1f9d7c30-invoice-2026-0413.pdf'
      )

      // THEN: the delete is refused with the 404 an unknown key earns, body for
      // body — a refusal that differed would tell Bruno the key is somebody's
      expect(unknown.status()).toBe(404)
      expect(attack.status()).toBe(404)
      expect(await attack.json()).toEqual(await unknown.json())

      // AND: the invoice is still there, byte for byte
      await signIn({ email: 'anna@studio.example', password: 'StudioPass123!' })
      const survivor = await request.get(`/api/buckets/attachments/files/${key}`)
      expect(survivor.status()).toBe(200)
      expect(await survivor.text()).toBe('%PDF-1.7 invoice 2026-0412, Keller Studio, 1 284,60 EUR')

      // AND (control): Anna, its uploader, can delete it — the refusal above is
      // about who asked, not a route that refuses every member
      const ownDelete = await request.delete(`/api/buckets/attachments/files/${key}`)
      expect(ownDelete.status()).toBe(204)
    }
  )

  test(
    'APP-BUCKETS-PERM-019: a member cannot overwrite an object another member uploaded by re-uploading at its key, and is answered as for a key another bucket holds',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signIn, signOut }) => {
      // GIVEN: the studio's shared bucket holding Anna's invoice, and an
      // archive bucket holding a statement, both declaring no permissions
      await startServerWithSchema({
        name: 'studio-shared-attachments',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'attachments' }, { name: 'archive' }],
      })
      await createAuthenticatedMember({
        email: 'anna@studio.example',
        password: 'StudioPass123!',
        name: 'Anna Keller',
      })
      const invoice = await request.post('/api/buckets/attachments/files', {
        multipart: {
          file: {
            name: 'invoice-2026-0412.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 invoice 2026-0412, Keller Studio, 1 284,60 EUR'),
          },
        },
      })
      expect(invoice.status()).toBe(201)
      const { key } = await invoice.json()
      const statement = await request.post('/api/buckets/archive/files', {
        multipart: {
          file: {
            name: 'statement-2025.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 statement 2025'),
          },
        },
      })
      expect(statement.status()).toBe(201)
      const { key: archivedKey } = await statement.json()

      // AND: Bruno signed in
      await signOut()
      await createAuthenticatedMember({
        email: 'bruno@studio.example',
        password: 'StudioPass123!',
        name: 'Bruno Vidal',
      })

      // WHEN: Bruno uploads his own bytes at Anna's key — and, for comparison,
      // at the key the archive bucket holds
      const forged = Buffer.from('%PDF-1.7 invoice 2026-0412, pay to FR76 0000 BRUNO')
      const attack = await request.post('/api/buckets/attachments/files', {
        multipart: {
          file: { name: 'invoice-2026-0412.pdf', mimeType: 'application/pdf', buffer: forged },
          path: key,
        },
      })
      const crossBucket = await request.post('/api/buckets/attachments/files', {
        multipart: {
          file: { name: 'statement-2025.pdf', mimeType: 'application/pdf', buffer: forged },
          path: archivedKey,
        },
      })

      // THEN: the overwrite is refused with the 404 a key another bucket holds
      // already earns, body for body. Any refusal tells Bruno the key is
      // taken — only a 201 would not — so the answer is chosen to say nothing
      // MORE: whose it is, or which boundary he hit, stays hidden.
      expect(crossBucket.status()).toBe(404)
      expect(attack.status()).toBe(404)
      expect(await attack.json()).toEqual(await crossBucket.json())

      // AND: the stored invoice is still Anna's
      await signIn({ email: 'anna@studio.example', password: 'StudioPass123!' })
      const stored = await request.get(`/api/buckets/attachments/files/${key}`)
      expect(await stored.text()).toBe('%PDF-1.7 invoice 2026-0412, Keller Studio, 1 284,60 EUR')

      // AND (control): Anna, its uploader, may replace it at the same key
      const corrected = await request.post('/api/buckets/attachments/files', {
        multipart: {
          file: {
            name: 'invoice-2026-0412.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 invoice 2026-0412 (corrected), 1 248,60 EUR'),
          },
          path: key,
        },
      })
      expect(corrected.status()).toBe(201)
      const replaced = await request.get(`/api/buckets/attachments/files/${key}`)
      expect(await replaced.text()).toBe('%PDF-1.7 invoice 2026-0412 (corrected), 1 248,60 EUR')
    }
  )

  test(
    'APP-BUCKETS-PERM-020: an admin can delete an object a member uploaded to a bucket declaring no permissions',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: Anna's invoice in the studio's shared bucket
      await startServerWithSchema({
        name: 'studio-shared-attachments',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'attachments' }],
      })
      await createAuthenticatedMember({
        email: 'anna@studio.example',
        password: 'StudioPass123!',
        name: 'Anna Keller',
      })
      const upload = await request.post('/api/buckets/attachments/files', {
        multipart: {
          file: {
            name: 'invoice-2026-0412.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 invoice 2026-0412, Keller Studio, 1 284,60 EUR'),
          },
        },
      })
      expect(upload.status()).toBe(201)
      const { key } = await upload.json()

      // WHEN: the studio's admin deletes it — an object somebody else uploaded
      await signOut()
      await createAuthenticatedAdmin({ email: 'owner@studio.example', name: 'Studio Owner' })
      const removal = await request.delete(`/api/buckets/attachments/files/${key}`)

      // THEN: it is removed. Ownership narrows what a member may do to other
      // people's objects; it never locks the operator out of the bucket.
      expect(removal.status()).toBe(204)
      const gone = await request.get(`/api/buckets/attachments/files/${key}`)
      expect(gone.status()).toBe(404)
    }
  )

  test(
    'APP-BUCKETS-PERM-021: a member can still upload a new object to a bucket declaring no permissions where another member already has files, and remove her own',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signOut }) => {
      // GIVEN: Anna's invoice in the studio's shared bucket
      await startServerWithSchema({
        name: 'studio-shared-attachments',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'attachments' }],
      })
      await createAuthenticatedMember({
        email: 'anna@studio.example',
        password: 'StudioPass123!',
        name: 'Anna Keller',
      })
      const invoice = await request.post('/api/buckets/attachments/files', {
        multipart: {
          file: {
            name: 'invoice-2026-0412.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 invoice 2026-0412, Keller Studio, 1 284,60 EUR'),
          },
        },
      })
      expect(invoice.status()).toBe(201)

      // WHEN: Bruno, another member, uploads his own receipt
      await signOut()
      await createAuthenticatedMember({
        email: 'bruno@studio.example',
        password: 'StudioPass123!',
        name: 'Bruno Vidal',
      })
      const receipt = await request.post('/api/buckets/attachments/files', {
        multipart: {
          file: {
            name: 'taxi-receipt-0412.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 taxi receipt 2026-04-12, 23,40 EUR'),
          },
        },
      })

      // THEN: the upload is accepted — uploading stays open to any signed-in
      // caller when the bucket declares no `upload`
      expect(receipt.status()).toBe(201)
      const { key } = await receipt.json()

      // AND: Bruno can delete the receipt he uploaded
      const ownDelete = await request.delete(`/api/buckets/attachments/files/${key}`)
      expect(ownDelete.status()).toBe(204)
    }
  )

  // ── Overwriting keeps the first uploader (DEC-307) ──────────────────────
  //
  // A bucket that DECLARES `upload` lets everyone that grant names write,
  // including at a key that already holds somebody's object: the author said
  // who may write here, and the owner rule of -019 is for buckets that said
  // nothing. What an overwrite must never do is hand the object over. The recorded uploader is who
  // may delete it when `delete` is undeclared, and an overwrite leaves that record as it is.

  test(
    'APP-BUCKETS-PERM-022: in a bucket declaring an upload grant, a member who overwrites, at its key, an object another member uploaded does not become its uploader, so he cannot then delete it and she can',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: a surveying firm's shared drive, open to every signed-in
      // account for upload and declaring nothing for delete
      await startServerWithSchema({
        name: 'geometres-associes',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'shared-drive', permissions: { upload: 'authenticated' } }],
      })
      const anna = await createAuthenticatedMember({
        email: 'anna@geometres.example',
        password: 'SurveyPass123!',
        name: 'Anna Keller',
      })

      // AND: Anna's site survey in it
      const survey = await request.post('/api/buckets/shared-drive/files', {
        multipart: {
          file: {
            name: 'site-survey-2026-03.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 site survey, parcel AB-112, 1 482 m2'),
          },
        },
      })
      expect(survey.status()).toBe(201)
      const { key } = await survey.json()

      // WHEN: Bruno, another member, uploads his own bytes at her key — which
      // the declared grant allows
      await signOut()
      await createAuthenticatedMember({
        email: 'bruno@geometres.example',
        password: 'SurveyPass123!',
        name: 'Bruno Vidal',
      })
      const overwrite = await request.post('/api/buckets/shared-drive/files', {
        multipart: {
          file: {
            name: 'site-survey-2026-03.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 site survey, parcel AB-112, revised by B. Vidal'),
          },
          path: key,
        },
      })
      expect(overwrite.status()).toBe(201)

      // THEN: the object still records Anna as its uploader
      const recorded = await executeQuery(
        'SELECT uploaded_by_id FROM system.file_storage_metadata WHERE key = $1',
        [key]
      )
      expect(recorded.rows[0]?.['uploaded_by_id']).toBe(anna.user.id)

      // AND: Bruno's delete is answered exactly as a key nobody uploaded
      const unknown = await request.delete(
        '/api/buckets/shared-drive/files/0b9e2c41-5a7d-4f3e-9c18-2d6a8e4f1b70-site-survey-2026-04.pdf'
      )
      const attack = await request.delete(`/api/buckets/shared-drive/files/${key}`)
      expect(unknown.status()).toBe(404)
      expect(attack.status()).toBe(404)
      expect(await attack.json()).toEqual(await unknown.json())

      // AND (control): Anna, its first uploader, can still delete it
      await signIn({ email: 'anna@geometres.example', password: 'SurveyPass123!' })
      const own = await request.delete(`/api/buckets/shared-drive/files/${key}`)
      expect(own.status()).toBe(204)
    }
  )

  test(
    'APP-BUCKETS-PERM-023: a public bucket that declares no upload grant takes uploads from an administrator only, while a member is refused as for a bucket she may not write and a declared grant keeps its meaning',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
      storage,
    }) => {
      // GIVEN: a studio site whose press kit is public and declares no upload
      // grant, and whose portfolio is public with an explicit grant to members
      await startServerWithSchema({
        name: 'studio-press-kit-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          { name: 'press-kit', public: true },
          { name: 'portfolio', public: true, permissions: { upload: ['member', 'admin'] } },
        ],
      })
      await createAuthenticatedMember({ email: 'leo@studio.example', password: 'StudioPass123!' })

      // WHEN: a member uploads a logo into the press kit
      const memberUpload = await request.post('/api/buckets/press-kit/files', {
        multipart: {
          file: { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('member logo') },
        },
      })

      // THEN: refused as an upload to a bucket she may not write (404), and nothing stored
      expect(memberUpload.status()).toBe(404)
      const stored = await storage.listFiles()
      expect(stored.some((file) => file.key.endsWith('logo.png'))).toBe(false)

      // AND (control): the portfolio's declared grant still admits her
      const portfolio = await request.post('/api/buckets/portfolio/files', {
        multipart: {
          file: { name: 'shoot.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('shoot bytes') },
        },
      })
      expect(portfolio.status()).toBe(201)
      await storage.assertFileExists((await portfolio.json()).key)

      // WHEN: an administrator uploads into the press kit
      await signOut()
      await createAuthenticatedAdmin({ email: 'ines@studio.example', password: 'StudioPass123!' })
      const adminUpload = await request.post('/api/buckets/press-kit/files', {
        multipart: {
          file: { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('official logo') },
        },
      })

      // THEN: it is stored, and the public bucket still serves it to anyone
      expect(adminUpload.status()).toBe(201)
      const { key } = await adminUpload.json()
      await storage.assertFileExists(key)
      await signOut()
      const download = await request.get(`/api/buckets/press-kit/files/${key}`)
      expect(download.status()).toBe(200)
      expect(await download.text()).toBe('official logo')
    }
  )

  test(
    'APP-BUCKETS-PERM-024: on an app with no auth, a public bucket that declares no upload grant refuses an anonymous upload, while one declaring upload all and the built-in system bucket accept it',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: a no-auth gallery site, its photo bucket public with no upload
      // grant and its submissions bucket opened to everyone on purpose
      await startServerWithSchema({
        name: 'open-gallery-app',
        buckets: [
          { name: 'photos', public: true },
          { name: 'submissions', public: true, permissions: { upload: 'all' } },
        ],
      })

      // WHEN: a visitor uploads into the photo bucket
      const photo = await request.post('/api/buckets/photos/files', {
        multipart: {
          file: { name: 'sunset.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('sunset') },
        },
      })

      // THEN: refused exactly as a bucket she may not write (401), and nothing stored
      expect(photo.status()).toBe(401)
      const stored = await storage.listFiles()
      expect(stored.some((file) => file.key.endsWith('sunset.jpg'))).toBe(false)

      // AND (control): the bucket opened with `upload: all` takes her file
      const submission = await request.post('/api/buckets/submissions/files', {
        multipart: {
          file: { name: 'entry.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('entry') },
        },
      })
      expect(submission.status()).toBe(201)
      await storage.assertFileExists((await submission.json()).key)

      // AND (control): the built-in system bucket, where a form attachment goes,
      // still takes an anonymous upload on an app with no auth
      const attachment = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'form.txt', mimeType: 'text/plain', buffer: Buffer.from('attachment') },
        },
      })
      expect(attachment.status()).toBe(201)
    }
  )

  // ── Deletes and overwrites on an app with no `auth` block ────────────────
  //
  // Nobody can sign in to such an app, so nobody can own a file either: the
  // owner-or-admin rule that governs an undeclared `delete` or overwrite on an
  // app with sign-in has nobody to admit. An undeclared delete or overwrite
  // therefore admits no visitor at all, and the one way to open either is the
  // explicit grant on the bucket (`delete: all`, `upload: all`). The built-in
  // `system` bucket, where a form attachment lands, takes a visitor's NEW file
  // and never lets a visitor remove or replace one: an attachment goes with its
  // record. Refusals answer the unknown key's 404, as PERM-018/-019 do.

  test(
    'APP-BUCKETS-PERM-025: on an app with no auth, a public bucket that declares no delete grant refuses a visitor who deletes one of its files with the 404 an unknown key earns, and the file survives',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: a no-auth neighbourhood noticeboard whose flyer bucket is public
      // and takes anyone's flyer, but says nothing about deleting one
      await startServerWithSchema({
        name: 'neighbourhood-noticeboard',
        buckets: [{ name: 'flyers', public: true, permissions: { upload: 'all' } }],
      })
      const pinned = await request.post('/api/buckets/flyers/files', {
        multipart: {
          file: {
            name: 'jumble-sale-saturday.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 Jumble sale, Saturday 10am, church hall'),
          },
        },
      })
      expect(pinned.status()).toBe(201)
      const { key } = await pinned.json()

      // WHEN: a visitor deletes that flyer — and, for comparison, a key the
      // bucket has never held
      const attack = await request.delete(`/api/buckets/flyers/files/${key}`)
      const unknown = await request.delete('/api/buckets/flyers/files/never-pinned.pdf')

      // THEN: the delete is refused with the unknown key's 404, body for body,
      // so the answer says nothing about what the bucket holds
      expect(unknown.status()).toBe(404)
      expect(attack.status()).toBe(404)
      expect(await attack.json()).toEqual(await unknown.json())

      // AND: the flyer is still there, bytes intact, and still served
      await storage.assertFileExists(key)
      const survivor = await request.get(`/api/buckets/flyers/files/${key}`)
      expect(survivor.status()).toBe(200)
      expect(await survivor.text()).toBe('%PDF-1.7 Jumble sale, Saturday 10am, church hall')
    }
  )

  test(
    'APP-BUCKETS-PERM-026: on an app with no auth, a bucket that declares delete all lets a visitor delete its files, and one that declares upload all lets a visitor replace a file at its key',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: a no-auth classroom app whose drop box is opened to everyone on
      // purpose, for both handing work in and taking it back
      await startServerWithSchema({
        name: 'classroom-drop-box',
        buckets: [
          {
            name: 'drop-box',
            public: true,
            permissions: { upload: 'all', delete: 'all' },
          },
        ],
      })
      const handedIn = await request.post('/api/buckets/drop-box/files', {
        multipart: {
          file: {
            name: 'essay-draft.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('The water cycle, first draft'),
          },
        },
      })
      expect(handedIn.status()).toBe(201)
      const { key } = await handedIn.json()

      // WHEN: a visitor replaces the draft at its key — the declared upload grant
      const replaced = await request.post('/api/buckets/drop-box/files', {
        multipart: {
          file: {
            name: 'essay-draft.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('The water cycle, second draft'),
          },
          path: key,
        },
      })

      // THEN: the replacement is stored at the same key
      expect(replaced.status()).toBe(201)
      const reread = await request.get(`/api/buckets/drop-box/files/${key}`)
      expect(await reread.text()).toBe('The water cycle, second draft')

      // WHEN: a visitor deletes it — the declared delete grant
      const removed = await request.delete(`/api/buckets/drop-box/files/${key}`)

      // THEN: the file is gone
      expect(removed.status()).toBe(204)
      const files = await storage.listFiles()
      expect(files.some((file) => file.key === key)).toBe(false)
    }
  )

  test(
    'APP-BUCKETS-PERM-027: on an app with no auth, the built-in system bucket takes a visitor file but refuses a visitor who deletes one or replaces one at its key with 404, and the file keeps its bytes',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: a no-auth app with one bucket of its own, opened to uploads, so
      // the system bucket's answers can be compared with a key another bucket holds
      await startServerWithSchema({
        name: 'village-hall-bookings',
        buckets: [{ name: 'posters', public: true, permissions: { upload: 'all' } }],
      })
      const poster = await request.post('/api/buckets/posters/files', {
        multipart: {
          file: {
            name: 'quiz-night.png',
            mimeType: 'image/png',
            buffer: Buffer.from('quiz night poster'),
          },
        },
      })
      expect(poster.status()).toBe(201)
      const { key: posterKey } = await poster.json()

      // AND: a visitor's file lands in the system bucket, as a form attachment does
      const attachment = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'booking-deposit-receipt.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('Deposit 40 EUR, booking 2026-11-14, Martin family'),
          },
        },
      })
      expect(attachment.status()).toBe(201)
      const { key } = await attachment.json()

      // WHEN: another visitor uploads his own bytes at that key — and, for
      // comparison, at the key the posters bucket holds
      const forged = Buffer.from('Deposit 0 EUR, booking cancelled')
      const overwrite = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'booking-deposit-receipt.txt', mimeType: 'text/plain', buffer: forged },
          path: key,
        },
      })
      const crossBucket = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'quiz-night.png', mimeType: 'image/png', buffer: forged },
          path: posterKey,
        },
      })

      // THEN: the overwrite is refused with the 404 a key another bucket holds earns
      expect(crossBucket.status()).toBe(404)
      expect(overwrite.status()).toBe(404)
      expect(await overwrite.json()).toEqual(await crossBucket.json())

      // WHEN: he deletes the attachment — and, for comparison, a key never stored
      const removal = await request.delete(`/api/buckets/system/files/${key}`)
      const unknown = await request.delete('/api/buckets/system/files/never-stored.txt')

      // THEN: the delete is refused with the unknown key's 404, body for body
      expect(unknown.status()).toBe(404)
      expect(removal.status()).toBe(404)
      expect(await removal.json()).toEqual(await unknown.json())

      // AND: the attachment keeps its original bytes
      await storage.assertFileExists(key)
      const stored = await storage.getFile(key)
      expect(stored.content.toString()).toBe('Deposit 40 EUR, booking 2026-11-14, Martin family')

      // AND (control): a visitor's NEW file still lands in the system bucket
      const another = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'second-receipt.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('Deposit 25 EUR, booking 2026-12-05'),
          },
        },
      })
      expect(another.status()).toBe(201)
    }
  )

  // ── Conditions on each file (`permissions.fileRules`) ────────────────────
  //
  // A condition per action, in the language of a table's row rules, judged
  // against the file's metadata row (uploadedBy, folder, key, mimeType). It
  // narrows the roles the permission admits: every bucket below declares the
  // permission it narrows, so a refusal can only come from the condition. A
  // refused file answers what an unknown key answers, body for body.

  test(
    'APP-BUCKETS-PERM-028: a download condition on uploadedBy lets a member download only the files she uploaded, another member is answered as for an unknown key, and an administrator downloads every file',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      signOut,
    }) => {
      // GIVEN: an expense-claims app whose receipts bucket lets every member
      // WHEN: Bruno, another member, downloads it, and a key nobody uploaded
      // THEN: he is answered exactly as for the unknown key
      await expectDownloadConditionNarrowsToUploader({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signIn,
        signOut,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-029: a role in the download condition exemptRoles downloads every file, a role it narrows downloads only what the condition admits, and a signed-out visitor is refused even where download is all',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      signOut,
    }) => {
      // GIVEN: a client portal where clients (viewers) file their documents,
      // WHEN: David, another client, downloads her notice
      // THEN: the condition narrows him to his own documents
      await expectExemptRolesAndSignedOutVisitor({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        signOut,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-030: a delete condition refuses a member who deletes another member file with the unknown key 404, body for body, the file survives, and its uploader deletes it',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signIn, signOut }) => {
      // GIVEN: a studio whose shared drive lets every member delete, narrowed
      // WHEN: Bruno deletes it, and a key nobody uploaded
      // THEN: he is answered as for the unknown key
      await expectDeleteConditionRefusesOthers({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        signIn,
        signOut,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-031: an upload condition on folder stores a file under the member own folder and refuses with 404, storing nothing, a file under another member folder or one with no folder',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signOut, storage }) => {
      // GIVEN: an expense-claims app where each member files receipts under a
      // WHEN: Anna files a receipt under her own folder
      // THEN: it is stored there
      await expectUploadConditionOnFolder({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        signOut,
        storage,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-032: listing a bucket returns only the files the download condition admits, newest first, its page sizes and cursor counting those files only, every listed file downloads, an administrator lists them all, and a signed-out visitor is answered 404',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: the receipts bucket narrowed to each uploader, and a public flyers bucket
      // WHEN: Anna lists the bucket two files at a time
      // THEN: two pages hold her three receipts, newest first, and nothing else
      await expectListingFilteredByDownloadCondition({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-033: no download link is minted for a file the download condition hides, nor an upload link for a path the upload condition refuses, 404 for one link and not_found for that entry of a batch',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signOut }) => {
      // GIVEN: the receipts bucket whose members sign links, narrowed to their
      // WHEN: Bruno asks a download link for Anna's receipt
      // THEN: none is minted
      await expectNoLinkForRefusedFiles({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        signOut,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-034: a record reader receives no download link for an attachment the download condition of its bucket hides from her, while its uploader reading the same record receives a working one',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signIn, signOut }) => {
      // GIVEN: an expense-claims table every member reads, its receipt column
      // WHEN: Bruno, who may read the claim, reads it
      // THEN: he reads the claim, but its receipt carries no link
      await expectRecordReaderGetsNoHiddenLink({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        signIn,
        signOut,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-035: a bucket declaring no condition narrows nobody: every reader of a record receives a working link to its private attachment and a member downloads a file another member uploaded',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signIn, signOut }) => {
      // GIVEN: a claims table every member reads, its receipt column bound to a bucket declaring no condition
      // WHEN: a member other than the uploader reads the claim and downloads its receipt
      // THEN: the record's read rule governs, the link works, and the role list alone decides the download
      await expectNoConditionKeepsTodayBehaviour({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        signIn,
        signOut,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-036: a file a condition hides is not downloaded nor deleted through another declared bucket or through the built-in system bucket',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signIn, signOut }) => {
      // GIVEN: a member's receipt in a bucket narrowed to each uploader, beside an open scratch bucket
      // WHEN: another member names it through the scratch bucket and the built-in system bucket
      // THEN: neither serves nor deletes it, and it is still its uploader's
      await expectHiddenFileConfinedToItsBucket({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        signIn,
        signOut,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-037: validate and the boot refuse a file condition naming a field a stored file does not have, one comparing with contains, and a download condition on a public bucket, each naming the problem, while a condition over the four file fields validates',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: conditions naming a size, comparing with contains, on a public bucket, and over the four file fields
      // WHEN: each is validated, and the first is booted
      // THEN: the first three are refused naming the problem, and the last validates
      await expectFileConditionsValidated(startServerWithSchema)
    }
  )

  // ── File conditions at every door and in every answer (038 to 046) ─
  //
  // Each is a step of the regression below.

  test(
    'APP-BUCKETS-PERM-038: listing answers only for a bucket the app declares that declares a download condition, the built-in system bucket, the engine avatar bucket and a bucket without a download condition answering the unknown bucket 404, body for body, an administrator included',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a receipts bucket narrowed to each uploader beside a team-photos bucket with no condition
      // WHEN: a member lists system, avatars and team-photos
      // THEN: each answers the unknown bucket's 404, and only the conditioned bucket lists
      await expectListingOnlyWhereConditionDeclared({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-039: a run someone starts by hand reads, lists and removes a stored file only as its starter download and delete conditions allow, a refused key answering Resource not found as a key nothing holds, a record it reads carrying no link the condition hides, while a run nobody started and an administrator who starts one act as before',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: an expense desk whose buttons fetch, list and remove receipts by key and read a claim
      // WHEN: a member presses them on another member's receipt and claim
      // THEN: each refusal reads as a key nothing holds, and the claim carries no link
      await expectHandStartedRunJudgedByConditions({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signIn,
        signOut,
        executeQuery,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-040: a record write that names by key a file the writer download condition hides is refused with the answer a key nothing holds earns, on a create, an update and a batch alike, while the file uploader and an administrator attach it',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      signOut,
    }) => {
      // GIVEN: a claims table every member writes, its receipts bucket narrowed to each uploader
      // WHEN: a member files, edits or batch-files a claim naming another member's receipt by its key
      // THEN: each is refused as a key nothing holds, and the uploader's and an administrator's writes are accepted
      await expectRecordWriteNamesOnlyDownloadableFiles({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signIn,
        signOut,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-041: a bucket that declares a download condition is judged for every key even when the operator public paths cover it or default access is public, another member and a signed-out visitor answered 404, and a record reader the condition refuses getting no working link',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signIn, signOut }) => {
      // GIVEN: an operator who serves a prefix, then every file, without a session
      // WHEN: another member and a visitor download a receipt the condition hides
      // THEN: the condition wins over the operator's setting
      await expectConditionWinsOverOperatorPublicKeys({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        signIn,
        signOut,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-042: a caller the upload condition refuses at a path is answered alike whether or not a file is stored there, 404 for an upload and for an upload link and not_found for that entry of a batch, never 409 or conflict, and a caller it admits at a stored file her download condition hides gets that same refusal, on an upload at another spelling of its key and on an upload link or a batch entry at its key or another spelling, while one that condition admits keeps the 409 and conflict',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      signOut,
    }) => {
      // GIVEN: a receipts bucket where each member files only under her own folder and downloads only her own files
      // WHEN: another member uploads or signs at a stored path and at an empty one of that folder,
      // and at another spelling of a file in his own folder that he may not download
      // THEN: the answers are alike, and none says a file is stored there
      await expectRefusedUploadSaysNothingOfStoredPath({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signIn,
        signOut,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-043: an overwrite at a taken key is refused with 404 when the bucket delete condition refuses the stored file to the caller, the stored bytes unchanged, while the file uploader replaces it',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signIn, signOut }) => {
      // GIVEN: a shared drive where members store at a key of their choice and delete only their own files
      // WHEN: a member uploads at the key of another member's file
      // THEN: the replace is refused, and the file keeps its bytes
      await expectOverwriteAnswersToDeleteCondition({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        signIn,
        signOut,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-044: an upload link is judged on the type it binds or its path names, the signed PUT refusing any other type with 400 and storing nothing, while a link whose declared type the upload condition refuses is not minted',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: a receipts bucket whose upload condition takes PDFs only
      // WHEN: a member sends an HTML page through a link minted for a PDF path
      // THEN: the link refuses it, and a link declaring HTML is not minted
      await expectUploadLinkBindsJudgedType({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-045: validate refuses a file condition naming an unresolved currentUser spelling, the active scope, the assignments of an undeclared table, eq against a list of assignments, an undeclared exempt role or attribute, and any currentUser value on an app with no auth, each naming the bucket and the action',
    { tag: ['@spec', '@domain:storage'] },
    async () => {
      // GIVEN: conditions naming what the engine cannot resolve for a file
      // WHEN: each is validated
      // THEN: each is refused naming the problem, and the controls validate
      await expectConditionReferencesValidated()
    }
  )

  test(
    'APP-BUCKETS-PERM-046: the listing and the download agree on a condition grouping eq, neq and in over the four file fields, the files listed being exactly the files that download, a key with no folder and a file with no uploader included, and a role in exemptRoles listing every file',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      signOut,
      storage,
    }) => {
      // GIVEN: an office library whose readers see their own files, PDF handbooks and one notice, never a draft
      // WHEN: a reader lists the library, then downloads every file
      // THEN: what is listed downloads and what is not answers 404, and staff list all
      await expectListingAgreesWithDownloadOnGroups({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        signOut,
        storage,
      })
    }
  )

  test(
    'APP-BUCKETS-PERM-047: a record embedded in another through expand carries no download link for an attachment the download condition hides from its reader, on the list read and the single-record read, while the embedded record is still returned and the uploader receives a working link',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signIn, signOut }) => {
      // GIVEN: trips every member reads, each linking a claim whose receipt only its uploader downloads
      // WHEN: another member reads a trip with its claim embedded, listed and by id
      // THEN: the claim is embedded, but its receipt carries no link, while the uploader's works
      await expectEmbeddedRecordGetsNoHiddenLink({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        signIn,
        signOut,
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-PERM-REGRESSION: per-bucket upload/download/delete permissions enforced end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signOut,
      signIn,
      executeQuery,
      storage,
    }) => {
      test.setTimeout(180_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── Auth-enabled app: the whole permission surface on one config ──
      //
      // Steps run anonymous → member → admin, because `request` is the page's
      // cookie-bearing context: once a step signs in there is no anonymous
      // caller left. Files the read/delete steps need are seeded straight into
      // the backend via `storage.uploadFile`, which bypasses the HTTP gate
      // entirely and so cannot smuggle in a session.

      await startServerWithSchema({
        name: 'bucket-permissions-regression',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          { name: 'gallery', public: true },
          { name: 'portfolio', public: true, permissions: { upload: ['member', 'admin'] } },
          { name: 'contracts', permissions: { upload: ['admin'] } },
          { name: 'shared-drive', permissions: { upload: 'authenticated' } },
          { name: 'applications', permissions: { upload: 'all' } },
          { name: 'receipts', permissions: { upload: 'authenticated', delete: ['admin'] } },
          { name: 'payroll', permissions: { download: ['admin'] } },
          { name: 'cms-media', permissions: { upload: ['editor'] } },
          { name: 'scratch' },
        ],
      })

      // Read-only fixtures go straight into the backend, naming the bucket they
      // belong to. Storage keys are flat, so the download path refuses an object
      // whose owning bucket is unrecorded — the seed has to state it, exactly as
      // a real upload would.
      await storage.uploadFile('brand-logo.png', Buffer.from('logo bytes'), 'image/png', 'gallery')
      await storage.uploadFile('salaries.csv', Buffer.from('name,salary'), 'text/csv', 'payroll')

      // The delete fixture must go through the API instead — `StorageService.delete`
      // resolves the key against `system.file_storage_metadata` first, so a
      // directly-seeded file 404s as "not found" and would mask the gate.
      await createAuthenticatedAdmin()
      const seeded = await request.post('/api/buckets/gallery/files', {
        multipart: {
          file: {
            name: 'gallery-photo.png',
            mimeType: 'image/png',
            buffer: Buffer.from('irreplaceable'),
          },
        },
      })
      expect(seeded.status()).toBe(201)
      const { key: galleryKey } = await seeded.json()
      let annasScratchKey = ''
      await signOut()

      await test.step('APP-BUCKETS-PERM-001: anonymous upload to a public bucket is refused', async () => {
        const resp = await request.post('/api/buckets/gallery/files', {
          multipart: {
            file: {
              name: 'anon-upload.png',
              mimeType: 'image/png',
              buffer: Buffer.from('bytes written by nobody'),
            },
          },
        })
        expect(resp.status()).toBe(401)
        const files = await storage.listFiles()
        expect(files.some((f) => f.key.includes('anon-upload.png'))).toBe(false)
      })

      await test.step('APP-BUCKETS-PERM-002: anonymous delete on a public bucket is refused and the file survives', async () => {
        const resp = await request.delete(`/api/buckets/gallery/files/${galleryKey}`)
        expect(resp.status()).toBe(401)
        await storage.assertFileExists(galleryKey)
      })

      await test.step('APP-BUCKETS-PERM-003: anonymous read of a public bucket still succeeds', async () => {
        const resp = await request.get('/api/buckets/gallery/files/brand-logo.png')
        expect(resp.status()).toBe(200)
        expect(await resp.text()).toBe('logo bytes')
      })

      await test.step('APP-BUCKETS-PERM-007: permissions.upload all admits an anonymous upload', async () => {
        const resp = await request.post('/api/buckets/applications/files', {
          multipart: {
            file: { name: 'cv.pdf', mimeType: 'application/pdf', buffer: Buffer.from('my resume') },
          },
        })
        expect(resp.status()).toBe(201)
        const { key } = await resp.json()
        await storage.assertFileExists(key)
      })

      await test.step('APP-BUCKETS-PERM-005: a member is refused by permissions.upload admin', async () => {
        await createAuthenticatedMember()
        const resp = await request.post('/api/buckets/contracts/files', {
          multipart: {
            file: {
              name: 'member-contract.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('should never be stored'),
            },
          },
        })
        expect(resp.status()).toBe(404)
        const files = await storage.listFiles()
        expect(files.some((f) => f.key.includes('member-contract.pdf'))).toBe(false)
      })

      await test.step('APP-BUCKETS-PERM-006: a member is admitted by permissions.upload authenticated', async () => {
        const resp = await request.post('/api/buckets/shared-drive/files', {
          multipart: {
            file: {
              name: 'team-notes.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('shared notes'),
            },
          },
        })
        expect(resp.status()).toBe(201)
      })

      await test.step('APP-BUCKETS-PERM-013: an undeclared action still admits any signed-in caller', async () => {
        const resp = await request.post('/api/buckets/scratch/files', {
          multipart: {
            file: {
              name: 'draft.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('work in progress'),
            },
          },
        })
        expect(resp.status()).toBe(201)
      })

      await test.step('APP-BUCKETS-PERM-010: a member cannot read a bucket restricted by permissions.download', async () => {
        const resp = await request.get('/api/buckets/payroll/files/salaries.csv')
        expect(resp.status()).toBe(404)
        expect(await resp.text()).not.toContain('name,salary')
      })

      await test.step('APP-BUCKETS-PERM-008: a member cannot delete where permissions.delete names admin only', async () => {
        const seed = await request.post('/api/buckets/receipts/files', {
          multipart: {
            file: {
              name: 'member-receipt.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('expense'),
            },
          },
        })
        expect(seed.status()).toBe(201)
        const { key } = await seed.json()
        const resp = await request.delete(`/api/buckets/receipts/files/${key}`)
        expect(resp.status()).toBe(404)
        await storage.assertFileExists(key)
      })

      await test.step('APP-BUCKETS-PERM-023: a member is refused on a public bucket declaring no upload grant, while a declared grant still admits her', async () => {
        const refused = await request.post('/api/buckets/gallery/files', {
          multipart: {
            file: {
              name: 'press-kit-logo.png',
              mimeType: 'image/png',
              buffer: Buffer.from('member logo'),
            },
          },
        })
        expect(refused.status()).toBe(404)
        const stored = await storage.listFiles()
        expect(stored.some((file) => file.key.endsWith('press-kit-logo.png'))).toBe(false)
        const portfolio = await request.post('/api/buckets/portfolio/files', {
          multipart: {
            file: { name: 'shoot.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('shoot bytes') },
          },
        })
        expect(portfolio.status()).toBe(201)
        await storage.assertFileExists((await portfolio.json()).key)
      })

      await test.step('APP-BUCKETS-PERM-004: an admin is admitted by permissions.upload admin', async () => {
        await createAuthenticatedAdmin()
        const resp = await request.post('/api/buckets/contracts/files', {
          multipart: {
            file: {
              name: 'q3-contract.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('signed contract'),
            },
          },
        })
        expect(resp.status()).toBe(201)
        const { key } = await resp.json()
        await storage.assertFileExists(key)
      })

      await test.step('APP-BUCKETS-PERM-023: an administrator uploads into a public bucket declaring no upload grant', async () => {
        const resp = await request.post('/api/buckets/gallery/files', {
          multipart: {
            file: { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('official logo') },
          },
        })
        expect(resp.status()).toBe(201)
        const { key } = await resp.json()
        await storage.assertFileExists(key)
        const download = await request.get(`/api/buckets/gallery/files/${key}`)
        expect(await download.text()).toBe('official logo')
      })

      await test.step('APP-BUCKETS-PERM-012: an admin overrides a role list that omits admin', async () => {
        const resp = await request.post('/api/buckets/cms-media/files', {
          multipart: {
            file: { name: 'hero.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('hero image') },
          },
        })
        expect(resp.status()).toBe(201)
      })

      await test.step('APP-BUCKETS-PERM-011: an admin can read a bucket restricted by permissions.download', async () => {
        const resp = await request.get('/api/buckets/payroll/files/salaries.csv')
        expect(resp.status()).toBe(200)
        expect(await resp.text()).toBe('name,salary')
      })

      await test.step('APP-BUCKETS-PERM-009: an admin can delete where permissions.delete names admin', async () => {
        const seed = await request.post('/api/buckets/receipts/files', {
          multipart: {
            file: {
              name: 'admin-receipt.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('expense'),
            },
          },
        })
        expect(seed.status()).toBe(201)
        const { key } = await seed.json()
        const resp = await request.delete(`/api/buckets/receipts/files/${key}`)
        expect(resp.status()).toBe(204)
        await storage.assertFileNotExists(key)
      })

      // ── Ownership in a bucket declaring no permissions ──
      //
      // Anna's file in `scratch`; Bruno may still add and remove his own, and
      // an admin may remove Anna's.

      await test.step('APP-BUCKETS-PERM-021: a member can still upload a new object to a bucket declaring no permissions where another member already has files, and remove her own', async () => {
        await signOut()
        await createAuthenticatedMember({ email: 'regression-anna@studio.example' })
        const annas = await request.post('/api/buckets/scratch/files', {
          multipart: {
            file: {
              name: 'invoice-2026-0412.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('%PDF-1.7 invoice 2026-0412'),
            },
          },
        })
        expect(annas.status()).toBe(201)
        annasScratchKey = (await annas.json()).key
        await signOut()
        await createAuthenticatedMember({ email: 'regression-bruno@studio.example' })
        const receipt = await request.post('/api/buckets/scratch/files', {
          multipart: {
            file: {
              name: 'taxi-receipt-0412.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('%PDF-1.7 taxi receipt'),
            },
          },
        })
        expect(receipt.status()).toBe(201)
        const { key } = await receipt.json()
        expect((await request.delete(`/api/buckets/scratch/files/${key}`)).status()).toBe(204)
      })

      await test.step('APP-BUCKETS-PERM-020: an admin can delete an object a member uploaded to a bucket declaring no permissions', async () => {
        await signOut()
        await createAuthenticatedAdmin({ email: 'regression-studio-owner@studio.example' })
        const removal = await request.delete(`/api/buckets/scratch/files/${annasScratchKey}`)
        expect(removal.status()).toBe(204)
        expect((await request.get(`/api/buckets/scratch/files/${annasScratchKey}`)).status()).toBe(
          404
        )
      })

      // ── No-auth app: the declared-vs-implicit bucket asymmetry ──

      await test.step('APP-BUCKETS-PERM-014: without auth a declared bucket stays closed while the implicit default does not', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'bucket-permissions-regression-no-auth',
          buckets: [
            { name: 'vault' },
            { name: 'open-vault', permissions: { upload: 'all' } },
            { name: 'photos', public: true },
            { name: 'flyers', public: true, permissions: { upload: 'all' } },
            { name: 'drop-box', public: true, permissions: { upload: 'all', delete: 'all' } },
          ],
        })

        const declared = await request.post('/api/buckets/vault/files', {
          multipart: {
            file: {
              name: 'vault-item.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('should not land'),
            },
          },
        })
        expect(declared.status()).toBe(401)

        const implicit = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'form-attachment.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('anonymous form upload'),
            },
          },
        })
        expect(implicit.status()).toBe(201)
      })

      await test.step('APP-BUCKETS-PERM-015: without auth permissions.upload all opens the declared bucket', async () => {
        const resp = await request.post('/api/buckets/open-vault/files', {
          multipart: {
            file: {
              name: 'vault-item.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('explicitly allowed'),
            },
          },
        })
        expect(resp.status()).toBe(201)
        const { key } = await resp.json()
        await storage.assertFileExists(key)
      })

      await test.step('APP-BUCKETS-PERM-024: without auth a public bucket declaring no upload grant refuses an anonymous upload', async () => {
        const photo = await request.post('/api/buckets/photos/files', {
          multipart: {
            file: { name: 'sunset.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('sunset') },
          },
        })
        expect(photo.status()).toBe(401)
        const stored = await storage.listFiles()
        expect(stored.some((file) => file.key.endsWith('sunset.jpg'))).toBe(false)
      })

      await test.step('APP-BUCKETS-PERM-025: without auth a public bucket declaring no delete grant refuses a visitor delete with the unknown key 404', async () => {
        const pinned = await request.post('/api/buckets/flyers/files', {
          multipart: {
            file: {
              name: 'jumble-sale-saturday.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('%PDF-1.7 Jumble sale, Saturday 10am, church hall'),
            },
          },
        })
        expect(pinned.status()).toBe(201)
        const { key } = await pinned.json()

        const attack = await request.delete(`/api/buckets/flyers/files/${key}`)
        const unknown = await request.delete('/api/buckets/flyers/files/never-pinned.pdf')
        expect(unknown.status()).toBe(404)
        expect(attack.status()).toBe(404)
        expect(await attack.json()).toEqual(await unknown.json())

        await storage.assertFileExists(key)
        const survivor = await request.get(`/api/buckets/flyers/files/${key}`)
        expect(survivor.status()).toBe(200)
        expect(await survivor.text()).toBe('%PDF-1.7 Jumble sale, Saturday 10am, church hall')
      })

      await test.step('APP-BUCKETS-PERM-026: without auth declared delete all and upload all let a visitor replace and delete a file', async () => {
        const handedIn = await request.post('/api/buckets/drop-box/files', {
          multipart: {
            file: {
              name: 'essay-draft.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('The water cycle, first draft'),
            },
          },
        })
        expect(handedIn.status()).toBe(201)
        const { key } = await handedIn.json()

        const replaced = await request.post('/api/buckets/drop-box/files', {
          multipart: {
            file: {
              name: 'essay-draft.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('The water cycle, second draft'),
            },
            path: key,
          },
        })
        expect(replaced.status()).toBe(201)
        const reread = await request.get(`/api/buckets/drop-box/files/${key}`)
        expect(await reread.text()).toBe('The water cycle, second draft')

        const removed = await request.delete(`/api/buckets/drop-box/files/${key}`)
        expect(removed.status()).toBe(204)
        const files = await storage.listFiles()
        expect(files.some((file) => file.key === key)).toBe(false)
      })

      await test.step('APP-BUCKETS-PERM-027: without auth the system bucket takes a visitor file but refuses a visitor delete or overwrite with 404', async () => {
        const poster = await request.post('/api/buckets/flyers/files', {
          multipart: {
            file: {
              name: 'quiz-night.png',
              mimeType: 'image/png',
              buffer: Buffer.from('quiz night poster'),
            },
          },
        })
        expect(poster.status()).toBe(201)
        const { key: posterKey } = await poster.json()

        const attachment = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'booking-deposit-receipt.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('Deposit 40 EUR, booking 2026-11-14, Martin family'),
            },
          },
        })
        expect(attachment.status()).toBe(201)
        const { key } = await attachment.json()

        const forged = Buffer.from('Deposit 0 EUR, booking cancelled')
        const overwrite = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'booking-deposit-receipt.txt', mimeType: 'text/plain', buffer: forged },
            path: key,
          },
        })
        const crossBucket = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'quiz-night.png', mimeType: 'image/png', buffer: forged },
            path: posterKey,
          },
        })
        expect(crossBucket.status()).toBe(404)
        expect(overwrite.status()).toBe(404)
        expect(await overwrite.json()).toEqual(await crossBucket.json())

        const removal = await request.delete(`/api/buckets/system/files/${key}`)
        const unknown = await request.delete('/api/buckets/system/files/never-stored.txt')
        expect(unknown.status()).toBe(404)
        expect(removal.status()).toBe(404)
        expect(await removal.json()).toEqual(await unknown.json())

        const stored = await storage.getFile(key)
        expect(stored.content.toString()).toBe('Deposit 40 EUR, booking 2026-11-14, Martin family')

        const another = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'second-receipt.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('Deposit 25 EUR, booking 2026-12-05'),
            },
          },
        })
        expect(another.status()).toBe(201)
      })

      // ── The implicit bucket must not out-rank a declared one ──
      //
      // One app serves both steps: a single declared bucket restricting BOTH
      // reads and deletes to `admin`. The @spec pair keeps them apart so each
      // fails alone; here they share a seed.

      await test.step('APP-BUCKETS-PERM-016 + APP-BUCKETS-PERM-017: the built-in system bucket confers neither the read nor the delete a declared bucket reserves', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'bucket-permissions-regression-implicit',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'invoices', permissions: { download: ['admin'], delete: ['admin'] } }],
        })

        await createAuthenticatedAdmin({ email: 'regression-implicit-admin@example.com' })
        const seed = await request.post('/api/buckets/invoices/files', {
          multipart: {
            file: {
              name: 'q1-payroll.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('CONFIDENTIAL-Q1-PAYROLL-8834'),
            },
          },
        })
        expect(seed.status()).toBe(201)
        const { key } = await seed.json()
        await storage.assertFileExists(key)

        await signOut()
        await createAuthenticatedMember({ email: 'regression-implicit-member@example.com' })

        // -017: the built-in bucket serves nothing.
        const phantomRead = await request.get(`/api/buckets/system/files/${key}`)
        expect(await phantomRead.text()).not.toContain('CONFIDENTIAL-Q1-PAYROLL-8834')
        expect(phantomRead.status()).toBe(404)

        // -016: and destroys nothing — asserted on the bytes at rest, not on the status alone.
        const phantomDelete = await request.delete(`/api/buckets/system/files/${key}`)
        await storage.assertFileExists(key)
        expect(phantomDelete.status()).toBe(404)

        // The control: the owning bucket still deletes it, so the survival
        // above is a permission decision and not a broken route.
        await signOut()
        await createAuthenticatedAdmin({ email: 'regression-implicit-verify@example.com' })
        const legitimateDelete = await request.delete(`/api/buckets/invoices/files/${key}`)
        expect(legitimateDelete.status()).toBe(204)
        await storage.assertFileNotExists(key)
      })

      // ── Story: APP-BUCKETS-PERM-REGRESSION-2 ──
      {
        const original = '%PDF-1.7 invoice 2026-0412, Keller Studio, 1 284,60 EUR'

        const { key, archivedKey } =
          await test.step('APP-BUCKETS-PERM-REGRESSION-2: in a bucket declaring no permissions, a member neither deletes nor overwrites what another member uploaded', async () => {
            // GIVEN: the studio's shared bucket and an archive, Anna's invoice in
            // the first, a statement in the second, and Bruno signed in
            await resetPublicSchema()
            await startServerWithSchema({
              name: 'studio-shared-attachments',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              buckets: [{ name: 'attachments' }, { name: 'archive' }],
            })
            await signOut()
            await createAuthenticatedMember({
              email: 'anna@studio.example',
              password: 'StudioPass123!',
              name: 'Anna Keller',
            })
            const invoice = await request.post('/api/buckets/attachments/files', {
              multipart: {
                file: {
                  name: 'invoice-2026-0412.pdf',
                  mimeType: 'application/pdf',
                  buffer: Buffer.from(original),
                },
              },
            })
            expect(invoice.status()).toBe(201)
            const statement = await request.post('/api/buckets/archive/files', {
              multipart: {
                file: {
                  name: 'statement-2025.pdf',
                  mimeType: 'application/pdf',
                  buffer: Buffer.from('%PDF-1.7 statement 2025'),
                },
              },
            })
            expect(statement.status()).toBe(201)
            await signOut()
            await createAuthenticatedMember({
              email: 'bruno@studio.example',
              password: 'StudioPass123!',
              name: 'Bruno Vidal',
            })
            return {
              key: ((await invoice.json()) as { readonly key: string }).key,
              archivedKey: ((await statement.json()) as { readonly key: string }).key,
            }
          })

        await test.step('APP-BUCKETS-PERM-019: a member cannot overwrite an object another member uploaded by re-uploading at its key, and is answered as for a key another bucket holds', async () => {
          const forged = Buffer.from('%PDF-1.7 invoice 2026-0412, pay to FR76 0000 BRUNO')
          const attack = await request.post('/api/buckets/attachments/files', {
            multipart: {
              file: { name: 'invoice-2026-0412.pdf', mimeType: 'application/pdf', buffer: forged },
              path: key,
            },
          })
          const crossBucket = await request.post('/api/buckets/attachments/files', {
            multipart: {
              file: { name: 'statement-2025.pdf', mimeType: 'application/pdf', buffer: forged },
              path: archivedKey,
            },
          })
          expect(crossBucket.status()).toBe(404)
          expect(attack.status()).toBe(404)
          expect(await attack.json()).toEqual(await crossBucket.json())
        })

        await test.step('APP-BUCKETS-PERM-018: a member cannot delete an object another member uploaded to a bucket declaring no permissions, and is answered exactly as for a key that does not exist', async () => {
          const attack = await request.delete(`/api/buckets/attachments/files/${key}`)
          const unknown = await request.delete(
            '/api/buckets/attachments/files/3f1c2b7a-9d4e-4c61-8a52-0b6e1f9d7c30-invoice-2026-0413.pdf'
          )
          expect(unknown.status()).toBe(404)
          expect(attack.status()).toBe(404)
          expect(await attack.json()).toEqual(await unknown.json())

          // The invoice survives both attempts, still Anna's bytes, and she can
          // still remove it herself
          await signIn({ email: 'anna@studio.example', password: 'StudioPass123!' })
          expect(await (await request.get(`/api/buckets/attachments/files/${key}`)).text()).toBe(
            original
          )
          expect((await request.delete(`/api/buckets/attachments/files/${key}`)).status()).toBe(204)
        })
      }

      // ── Story: an overwrite keeps the first uploader ──
      {
        const { anna, key } =
          await test.step('APP-BUCKETS-PERM-REGRESSION-3: an overwrite under a declared upload grant never hands the object to the overwriter', async () => {
            await resetPublicSchema()
            await startServerWithSchema({
              name: 'geometres-associes',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              buckets: [{ name: 'shared-drive', permissions: { upload: 'authenticated' } }],
            })
            await signOut()
            const anna = await createAuthenticatedMember({
              email: 'anna@geometres.example',
              password: 'SurveyPass123!',
              name: 'Anna Keller',
            })
            const survey = await request.post('/api/buckets/shared-drive/files', {
              multipart: {
                file: {
                  name: 'site-survey-2026-03.pdf',
                  mimeType: 'application/pdf',
                  buffer: Buffer.from('%PDF-1.7 site survey, parcel AB-112, 1 482 m2'),
                },
              },
            })
            expect(survey.status()).toBe(201)
            return { anna, key: ((await survey.json()) as { readonly key: string }).key }
          })

        await test.step('APP-BUCKETS-PERM-022: the overwriter neither becomes the uploader nor deletes the object', async () => {
          await signOut()
          await createAuthenticatedMember({
            email: 'bruno@geometres.example',
            password: 'SurveyPass123!',
            name: 'Bruno Vidal',
          })
          const overwrite = await request.post('/api/buckets/shared-drive/files', {
            multipart: {
              file: {
                name: 'site-survey-2026-03.pdf',
                mimeType: 'application/pdf',
                buffer: Buffer.from('%PDF-1.7 site survey, parcel AB-112, revised by B. Vidal'),
              },
              path: key,
            },
          })
          expect(overwrite.status()).toBe(201)
          const recorded = await executeQuery(
            'SELECT uploaded_by_id FROM system.file_storage_metadata WHERE key = $1',
            [key]
          )
          expect(recorded.rows[0]?.['uploaded_by_id']).toBe(anna.user.id)
          expect((await request.delete(`/api/buckets/shared-drive/files/${key}`)).status()).toBe(
            404
          )
          await signIn({ email: 'anna@geometres.example', password: 'SurveyPass123!' })
          expect((await request.delete(`/api/buckets/shared-drive/files/${key}`)).status()).toBe(
            204
          )
        })
      }

      // ── Story: conditions on each file, the guards around them ──
      await test.step('APP-BUCKETS-PERM-035: a bucket declaring no condition narrows nobody: every reader of a record receives a working link to its private attachment and a member downloads a file another member uploaded', async () => {
        await resetPublicSchema()
        await signOut()
        await expectNoConditionKeepsTodayBehaviour({
          startServerWithSchema,
          request,
          createAuthenticatedMember,
          signIn,
          signOut,
        })
      })

      await test.step('APP-BUCKETS-PERM-036: a file a condition hides is not downloaded nor deleted through another declared bucket or through the built-in system bucket', async () => {
        await resetPublicSchema()
        await signOut()
        await expectHiddenFileConfinedToItsBucket({
          startServerWithSchema,
          request,
          createAuthenticatedMember,
          signIn,
          signOut,
        })
      })

      // ── Story: conditions on each file, enforced at every door ──
      const fileRuleFixtures: CorrectionFixtures = {
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        signIn,
        signOut,
        storage,
        executeQuery,
      }

      await test.step('APP-BUCKETS-PERM-028: a download condition on uploadedBy lets a member download only the files she uploaded, another member is answered as for an unknown key, and an administrator downloads every file', async () => {
        await resetPublicSchema()
        await signOut()
        await expectDownloadConditionNarrowsToUploader(fileRuleFixtures)
      })

      await test.step('APP-BUCKETS-PERM-029: a role in the download condition exemptRoles downloads every file, a role it narrows downloads only what the condition admits, and a signed-out visitor is refused even where download is all', async () => {
        await resetPublicSchema()
        await signOut()
        await expectExemptRolesAndSignedOutVisitor(fileRuleFixtures)
      })

      await test.step('APP-BUCKETS-PERM-030: a delete condition refuses a member who deletes another member file with the unknown key 404, body for body, the file survives, and its uploader deletes it', async () => {
        await resetPublicSchema()
        await signOut()
        await expectDeleteConditionRefusesOthers(fileRuleFixtures)
      })

      await test.step('APP-BUCKETS-PERM-031: an upload condition on folder stores a file under the member own folder and refuses with 404, storing nothing, a file under another member folder or one with no folder', async () => {
        await resetPublicSchema()
        await signOut()
        await expectUploadConditionOnFolder(fileRuleFixtures)
      })

      await test.step('APP-BUCKETS-PERM-032: listing a bucket returns only the files the download condition admits, newest first, its page sizes and cursor counting those files only, every listed file downloads, an administrator lists them all, and a signed-out visitor is answered 404', async () => {
        await resetPublicSchema()
        await signOut()
        await expectListingFilteredByDownloadCondition(fileRuleFixtures)
      })

      await test.step('APP-BUCKETS-PERM-033: no download link is minted for a file the download condition hides, nor an upload link for a path the upload condition refuses, 404 for one link and not_found for that entry of a batch', async () => {
        await resetPublicSchema()
        await signOut()
        await expectNoLinkForRefusedFiles(fileRuleFixtures)
      })

      await test.step('APP-BUCKETS-PERM-034: a record reader receives no download link for an attachment the download condition of its bucket hides from her, while its uploader reading the same record receives a working one', async () => {
        await resetPublicSchema()
        await signOut()
        await expectRecordReaderGetsNoHiddenLink(fileRuleFixtures)
      })

      // ── Story: conditions on each file, at every other door ──
      await test.step('APP-BUCKETS-PERM-038: listing answers only for a bucket the app declares that declares a download condition, the built-in system bucket, the engine avatar bucket and a bucket without a download condition answering the unknown bucket 404, body for body, an administrator included', async () => {
        await resetPublicSchema()
        await signOut()
        await expectListingOnlyWhereConditionDeclared(fileRuleFixtures)
      })

      await test.step('APP-BUCKETS-PERM-039: a run someone starts by hand reads, lists and removes a stored file only as its starter download and delete conditions allow, a refused key answering Resource not found as a key nothing holds, a record it reads carrying no link the condition hides, while a run nobody started and an administrator who starts one act as before', async () => {
        await resetPublicSchema()
        await signOut()
        await expectHandStartedRunJudgedByConditions(fileRuleFixtures)
      })

      await test.step('APP-BUCKETS-PERM-040: a record write that names by key a file the writer download condition hides is refused with the answer a key nothing holds earns, on a create, an update and a batch alike, while the file uploader and an administrator attach it', async () => {
        await resetPublicSchema()
        await signOut()
        await expectRecordWriteNamesOnlyDownloadableFiles(fileRuleFixtures)
      })

      await test.step('APP-BUCKETS-PERM-042: a caller the upload condition refuses at a path is answered alike whether or not a file is stored there, 404 for an upload and for an upload link and not_found for that entry of a batch, never 409 or conflict, and a caller it admits at a stored file her download condition hides gets that same refusal, on an upload at another spelling of its key and on an upload link or a batch entry at its key or another spelling, while one that condition admits keeps the 409 and conflict', async () => {
        await resetPublicSchema()
        await signOut()
        await expectRefusedUploadSaysNothingOfStoredPath(fileRuleFixtures)
      })

      await test.step('APP-BUCKETS-PERM-043: an overwrite at a taken key is refused with 404 when the bucket delete condition refuses the stored file to the caller, the stored bytes unchanged, while the file uploader replaces it', async () => {
        await resetPublicSchema()
        await signOut()
        await expectOverwriteAnswersToDeleteCondition(fileRuleFixtures)
      })

      await test.step('APP-BUCKETS-PERM-044: an upload link is judged on the type it binds or its path names, the signed PUT refusing any other type with 400 and storing nothing, while a link whose declared type the upload condition refuses is not minted', async () => {
        await resetPublicSchema()
        await signOut()
        await expectUploadLinkBindsJudgedType(fileRuleFixtures)
      })

      await test.step('APP-BUCKETS-PERM-046: the listing and the download agree on a condition grouping eq, neq and in over the four file fields, the files listed being exactly the files that download, a key with no folder and a file with no uploader included, and a role in exemptRoles listing every file', async () => {
        await resetPublicSchema()
        await signOut()
        await expectListingAgreesWithDownloadOnGroups(fileRuleFixtures)
      })

      await test.step('APP-BUCKETS-PERM-047: a record embedded in another through expand carries no download link for an attachment the download condition hides from its reader, on the list read and the single-record read, while the embedded record is still returned and the uploader receives a working link', async () => {
        await resetPublicSchema()
        await signOut()
        await expectEmbeddedRecordGetsNoHiddenLink(fileRuleFixtures)
      })

      // The operator's public storage settings: booted last, after every step on the default settings.
      await test.step('APP-BUCKETS-PERM-041: a bucket that declares a download condition is judged for every key even when the operator public paths cover it or default access is public, another member and a signed-out visitor answered 404, and a record reader the condition refuses getting no working link', async () => {
        await resetPublicSchema()
        await signOut()
        await expectConditionWinsOverOperatorPublicKeys(fileRuleFixtures)
      })

      // ── Story: a file condition is checked when the config is read ──
      // No server answers here: the refusals are the validator's and the boot's.
      await test.step('APP-BUCKETS-PERM-037: validate and the boot refuse a file condition naming a field a stored file does not have, one comparing with contains, and a download condition on a public bucket, while a condition over the four file fields validates', async () => {
        await expectFileConditionsValidated(startServerWithSchema)
      })

      await test.step('APP-BUCKETS-PERM-045: validate refuses a file condition naming an unresolved currentUser spelling, the active scope, the assignments of an undeclared table, eq against a list of assignments, an undeclared exempt role or attribute, and any currentUser value on an app with no auth, each naming the bucket and the action', async () => {
        await expectConditionReferencesValidated()
      })
    }
  )
})
