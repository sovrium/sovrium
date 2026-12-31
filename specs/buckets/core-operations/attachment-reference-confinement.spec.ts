/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { latestRunIdOf, respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  makeTestPdf,
  pdfDataUri,
  startAssetProject,
  writeAssetProject,
} from '@/specs/fixtures/documents'
import { asApiKey } from '@/specs/fixtures/mcp'
import {
  PROJECT_ADMIN_ENV,
  signInToProject,
  uploadToProjectBucket,
} from '@/specs/fixtures/project-session'
import { DB_ENGINES, type DbEngine } from '@/specs/helpers/db-engines'
import { openHeldStore } from '@/specs/helpers/held-doors'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the storage keys a RECORD carries.
 *
 * User Story: US-BUCKETS-CORE-OPERATIONS-006
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHAT A RECORD'S STORAGE KEY IS HELD TO
 * ──────────────────────────────────────────────────────────────────────────
 * US-004 and US-005 hold the FILE endpoints to the bucket a file belongs to. A record names files
 * too: an attachment column stores a storage key, keys are not secret (the upload response returns
 * them, the record enricher publishes them), and every reader of the record trusts it — the
 * attachment URL, the `storeMetadata` enrichment, and any `file/*` or `ai/transcribe` step. So the
 * record write path judges each key it is handed.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE CONTRACT
 * ──────────────────────────────────────────────────────────────────────────
 * Every attachment key named by a record create or update, or by a JSON form
 * submission, must (1) have a storage-catalog row, (2) be catalogued under the
 * column's bucket, (3) be downloadable by the writer's ROLE. Any failure is a
 * 400 carrying ONE message for all three reasons. Nothing is written.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ORACLE DESIGN
 * ──────────────────────────────────────────────────────────────────────────
 * NO KEY-EXISTENCE ORACLE. Every refusal is compared byte for byte with the
 * answer the same caller gets, in the same column, for a key that does not
 * exist at all. A status check alone would pass against an endpoint that
 * answers `400 "this file belongs to the payroll bucket"` — which is the very
 * probe the rule forbids.
 *
 * CAPABILITY. Every criterion first shows the same caller writing successfully
 * without the foreign key, so a refusal cannot be satisfied by an endpoint that
 * refuses every write. `-003` is the positive control for the whole file: a
 * rule that refused every key would fail it.
 *
 * EFFECT. A refusal is also read off the database: the row must be absent (or,
 * for an update, unchanged). A 400 that still wrote the row is the worst case.
 *
 * ISOLATION. Each refusal criterion breaks exactly ONE of the three conditions:
 * `-001` breaks only (3) — the key is in the column's own bucket; `-002` breaks
 * only (2) — the member can download the file; `-005` breaks only (1) — the
 * bytes exist in storage, with no catalog row.
 */

/** The one refusal message, shared by every reason (no existence oracle). */
const ATTACHMENT_REFUSAL =
  "Attachment must reference a file uploaded to this field's bucket that you can access"

/** A well-formed key no upload ever produced — the reference refusal. */
const NONEXISTENT_KEY = '3f1c2a9e-8b7d-4e6f-a1b2-c3d4e5f60718-note-de-frais-inexistante.pdf'

const PAYSLIP_MARKER = 'BULLETIN-DE-PAIE-AOUT-2026-DUPONT-NET-3412-EUR'

/**
 * Cabinet Moreau Conseil's reimbursement desk.
 *
 * - `justificatifs` — receipts for expense claims. Admins and members upload
 *   and download.
 * - `archives` — last year's scanned receipts. Also open to members, which is
 *   what lets `-002` break the bucket condition ALONE.
 * - `paie` — payslips. Admin only, for every action.
 *
 * `demandes_remboursement` is writable by members. Its `justificatif` column
 * is bound to `justificatifs` and its `bulletin_paie` column to `paie` — a
 * transport allowance is claimed against the employee's payslip — so `-001`
 * can name a payroll file in the payroll column and break the role condition
 * ALONE.
 */
const reimbursementApp = {
  name: 'cabinet-moreau-remboursements',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
  },
  buckets: [
    {
      name: 'justificatifs',
      permissions: {
        upload: ['admin', 'member'],
        download: ['admin', 'member'],
        delete: ['admin'],
      },
    },
    {
      name: 'archives',
      permissions: {
        upload: ['admin', 'member'],
        download: ['admin', 'member'],
        delete: ['admin'],
      },
    },
    {
      name: 'paie',
      permissions: { upload: ['admin'], download: ['admin'], delete: ['admin'] },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'demandes_remboursement',
      fields: [
        { id: 1, name: 'objet', type: 'single-line-text', required: true },
        { id: 2, name: 'montant', type: 'decimal' },
        { id: 3, name: 'justificatif', type: 'single-attachment', bucket: 'justificatifs' },
        { id: 4, name: 'bulletin_paie', type: 'single-attachment', bucket: 'paie' },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'remboursement',
      title: 'Demande de remboursement',
      submitTo: { table: 'demandes_remboursement' },
      fields: [
        { kind: 'table-field', column: 'objet', required: true },
        { kind: 'table-field', column: 'montant' },
        { kind: 'table-field', column: 'justificatif' },
      ],
    },
  ],
} as const

/** Upload one file through the API and return the key the server assigned. */
const uploadThroughApi = async (
  request: APIRequestContext,
  bucket: string,
  name: string,
  content: string
): Promise<string> => {
  const upload = await request.post(`/api/buckets/${bucket}/files`, {
    multipart: {
      file: { name, mimeType: 'application/pdf', buffer: Buffer.from(content) },
    },
  })
  expect(upload.status()).toBe(201)
  return (await upload.json()).key as string
}

/** Store a real PDF through the files API, as an admin does, and answer its key. */
const uploadPdfThroughApi = async (
  request: APIRequestContext,
  bucket: string,
  name: string,
  bytes: Buffer
): Promise<string> => {
  const upload = await request.post(`/api/buckets/${bucket}/files`, {
    multipart: { file: { name, mimeType: 'application/pdf', buffer: bytes } },
  })
  expect(upload.status()).toBe(201)
  return (await upload.json()).key as string
}

/**
 * `-023`, `-024`, `-028` — a `pdf/pages` step: page 1 of the file in `source` of
 * record `from`, attached to `to`.`field` of the same table.
 */
const cutFirstPage = (
  field: string,
  { table, source }: { readonly table: string; readonly source: string } = {
    table: 'clients',
    source: 'signed_contract',
  }
) => ({
  name: 'cutPage',
  type: 'pdf',
  operator: 'pages',
  props: {
    file: {
      record: { table, id: '{{trigger.data.from}}', field: source },
    },
    operation: 'extract',
    pages: '1',
    output: {
      filename: 'extrait-contrat.pdf',
      attachTo: { table, record: '{{trigger.data.to}}', field },
    },
  },
})

/**
 * `-025` to `-027` — the client file of the PDF actions guide: store the cover
 * the call sends, then merge it with the first page of the same client's
 * signed contract and `closing`, and attach the merge to the client's file.
 * `closing` is a list of further inputs, or one template the call resolves
 * into the whole input list.
 */
const buildClientFileSteps = (
  closing: readonly Readonly<Record<string, unknown>>[] | string
): readonly Readonly<Record<string, unknown>>[] => [
  {
    name: 'storeCover',
    type: 'file',
    operator: 'upload',
    props: {
      source: '{{trigger.data.cover}}',
      bucket: 'client-files',
      contentType: 'application/pdf',
    },
  },
  {
    name: 'buildClientFile',
    type: 'pdf',
    operator: 'merge',
    props: {
      inputs:
        typeof closing === 'string'
          ? closing
          : [
              { step: 'storeCover' },
              {
                file: {
                  record: {
                    table: 'clients',
                    id: '{{trigger.data.id}}',
                    field: 'signed_contract',
                  },
                },
                pages: '1',
              },
              ...closing,
            ],
      output: {
        filename: 'dossier-client.pdf',
        attachTo: { table: 'clients', record: '{{trigger.data.id}}', field: 'client_file' },
      },
    },
  },
]

/** `-025`, `-027` — what client `id`'s record on a project answers, as text, read by the admin. */
const projectClientText = async (url: string, cookie: string, id: string): Promise<string> =>
  (await fetch(`${url}/api/tables/clients/records/${id}`, { headers: { cookie } })).text()

/** `-027` — the key client `id`'s client file names on a project, or `null`. */
const projectClientFileKey = async (url: string, cookie: string, id: string): Promise<unknown> => {
  const record = JSON.parse(await projectClientText(url, cookie, id)) as {
    readonly fields?: { readonly client_file?: { readonly key?: unknown } | null }
  }
  return record.fields?.client_file?.key ?? null
}

/** The step error of the latest run of `automation`, once it failed at `step`. */
const failedStepError = async (
  request: APIRequestContext,
  automation: string,
  step = 'attachFile'
): Promise<string> => {
  const runId = await latestRunIdOf(request, automation)
  const detail = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
    readonly status: string
    readonly steps: readonly {
      readonly name: string
      readonly status: string
      readonly error?: string | null
    }[]
  }
  const failed = detail.steps.find((candidate) => candidate.name === step)
  expect(detail.status).toBe('failed')
  expect(failed?.status).toBe('failed')
  return String(failed?.error)
}

/** The refusal a key nothing holds earns from `attach-as-app`: every refusal is compared with it. */
const missingKeyRefusal = async (request: APIRequestContext, sender: string): Promise<string> => {
  await request.post('/api/automations/attach-as-app/webhook', {
    data: { sender, fileKey: NONEXISTENT_KEY },
  })
  const missing = await failedStepError(request, 'attach-as-app', 'attachContract')
  expect(missing).toContain(ATTACHMENT_REFUSAL)
  return missing
}

/** The fixtures the shared criterion bodies below read. */
type ReferenceFixtures = { readonly request: APIRequestContext } & Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember' | 'signIn'
>

/**
 * A quotes desk whose assistant accepts uploads into `chat-uploads`, and whose
 * `devis` table files a scanned quote in that same bucket, keeping its size
 * and type on the record.
 */
const chatQuotesApp = {
  name: 'atelier-devis',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'chat-uploads' }],
  agents: [{ name: 'quote-agent', role: 'member', systemPrompt: 'You review quotes.' }],
  pages: [
    {
      name: 'assistant',
      path: '/assistant',
      components: [
        {
          type: 'ai-chat',
          id: 'assistant-chat',
          agent: 'quote-agent',
          attachments: { bucket: 'chat-uploads', accept: ['text/csv'], maxSizeMb: 1 },
        },
      ],
    },
  ],
  tables: [
    {
      id: 1,
      name: 'devis',
      fields: [
        { id: 1, name: 'titre', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'scan',
          type: 'single-attachment',
          bucket: 'chat-uploads',
          storeMetadata: true,
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
    },
  ],
} as const

/**
 * A team directory whose `portrait` column is bound to `avatars`, which the app
 * does not declare: the engine's own avatar bucket serves it.
 */
const teamDirectoryApp = {
  name: 'annuaire-equipe',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'equipe',
      fields: [
        { id: 1, name: 'nom', type: 'single-line-text', required: true },
        { id: 2, name: 'portrait', type: 'single-attachment', bucket: 'avatars' },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
    },
  ],
} as const

/** A one-pixel PNG an avatar upload decodes. */
const PORTRAIT_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/**
 * APP-BUCKETS-ATTACHMENT-REF-015, as one callable body shared by its @spec test and the regression.
 * `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectChatKeyReferenceRefused = async ({
  startServerWithSchema,
  request,
  executeQuery,
  createAuthenticatedMember,
  signIn,
}: Pick<
  ReferenceFixtures,
  'startServerWithSchema' | 'request' | 'executeQuery' | 'createAuthenticatedMember' | 'signIn'
>): Promise<void> => {
  // GIVEN: Alice, a member, attached a supplier's quote to her chat
  await startServerWithSchema(chatQuotesApp)
  await createAuthenticatedMember({ email: 'alice@atelier-devis.example', password: 'Pass123!' })
  const upload = await request.post('/api/ai/chat/attachments?chat=assistant-chat', {
    multipart: {
      file: {
        name: 'devis-menuiserie-caron.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('ligne,description,montant_eur\n1,Escalier chêne,8400\n'),
      },
    },
  })
  expect(upload.status()).toBe(201)
  const { attachmentId } = (await upload.json()) as { attachmentId: string }
  const stored = await executeQuery(
    'SELECT storage_key FROM system.ai_chat_attachments WHERE id = $1',
    [attachmentId]
  )
  const chatKey = (stored.rows[0] as { storage_key: string }).storage_key
  expect(chatKey.startsWith('ai-chat/')).toBe(true)

  // AND: Bruno, another member, who may file quotes
  await createAuthenticatedMember({ email: 'bruno@atelier-devis.example', password: 'Pass123!' })

  // WHEN: Bruno files a quote whose scan names Alice's upload, then the
  // same key spelled in capitals, then a key nothing holds
  const file = (scan: string) =>
    request.post('/api/tables/devis/records', {
      data: { titre: 'Escalier — Menuiserie Caron', scan },
    })
  const attack = await file(chatKey)
  const shouted = await file(chatKey.replace(/^ai-chat\//, 'AI-CHAT/'))
  const missing = await file(NONEXISTENT_KEY)

  // THEN: all three are refused with the one message, byte for byte alike
  expect(attack.status()).toBe(400)
  const refusal = await attack.text()
  expect(JSON.parse(refusal).message).toBe(ATTACHMENT_REFUSAL)
  expect(await shouted.text()).toBe(refusal)
  expect(await missing.text()).toBe(refusal)

  // WHEN: Alice files her own upload's key
  await signIn({ email: 'alice@atelier-devis.example', password: 'Pass123!' })
  const own = await file(chatKey)

  // THEN: hers is refused too: a chat upload is served by the chat alone
  expect(own.status()).toBe(400)
  expect(await own.text()).toBe(refusal)

  // AND: no quote was filed, so no record holds the upload's size or type
  const rows = await executeQuery('SELECT COUNT(*) AS n FROM devis')
  expect(Number((rows.rows as ReadonlyArray<{ readonly n: unknown }>)[0]?.n)).toBe(0)

  // WHEN (control): Alice files a quote whose scan she uploaded to the bucket itself
  const scanKey = await uploadThroughApi(
    request,
    'chat-uploads',
    'devis-caron-scan.pdf',
    'DEVIS-CARON-ESCALIER-8400-EUR'
  )
  const filed = await file(scanKey)

  // THEN (control): it is filed
  expect(filed.status()).toBe(201)
}

/**
 * APP-BUCKETS-ATTACHMENT-REF-016, as one callable body shared by its @spec test and the regression.
 * `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectAvatarReferenceJudgedAsDownload = async ({
  startServerWithSchema,
  request,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  ReferenceFixtures,
  'startServerWithSchema' | 'request' | 'executeQuery' | 'createAuthenticatedMember'
>): Promise<void> => {
  // GIVEN: Léa, a member of a team directory whose portrait column is
  // bound to `avatars`, which the app does not declare, has set her avatar
  await startServerWithSchema(teamDirectoryApp)
  await createAuthenticatedMember({ email: 'lea@annuaire-equipe.example', password: 'Pass123!' })
  const avatar = await request.post('/api/account/avatar', {
    multipart: { file: { name: 'lea.png', mimeType: 'image/png', buffer: PORTRAIT_PNG } },
  })
  expect(avatar.status()).toBe(201)
  const exported = (await (await request.get('/api/account/export')).json()) as {
    profile: { image: string }
  }
  const avatarKey = exported.profile.image.replace(/^\/api\/buckets\/avatars\/files\//, '')

  // AND (control): the files API serves it
  const served = await request.get(`/api/buckets/avatars/files/${avatarKey}`)
  expect(served.status()).toBe(200)

  // WHEN: she adds herself to the directory with her avatar as her portrait
  const created = await request.post('/api/tables/equipe/records', {
    data: { nom: 'Léa Fontaine', portrait: avatarKey },
  })

  // THEN: the record is written, naming her avatar
  expect(created.status()).toBe(201)
  const rows = await executeQuery('SELECT portrait FROM equipe')
  expect(JSON.stringify(rows.rows[0]?.['portrait'])).toContain(avatarKey)

  // AND (control): a key nothing holds is still refused with the one message
  const missing = await request.post('/api/tables/equipe/records', {
    data: { nom: 'Personne', portrait: NONEXISTENT_KEY },
  })
  expect(missing.status()).toBe(400)
  expect(JSON.parse(await missing.text()).message).toBe(ATTACHMENT_REFUSAL)
}

test.describe('US-BUCKETS-CORE-OPERATIONS-006: Attachment reference confinement', () => {
  test(
    'APP-BUCKETS-ATTACHMENT-REF-001: a record naming a file the writer role cannot download is refused like a missing file',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: the payroll manager files Julien Dupont's August payslip in
      // `paie`, which only admins may download.
      await startServerWithSchema(reimbursementApp)
      await createAuthenticatedAdmin({ email: 'paie@cabinet-moreau.example' })
      const payslipKey = await uploadThroughApi(
        request,
        'paie',
        'bulletin-2026-08-dupont.pdf',
        PAYSLIP_MARKER
      )

      // AND: a member of the reimbursement desk, who holds no right on `paie`.
      await signOut()
      await createAuthenticatedMember({ email: 'camille.martin@cabinet-moreau.example' })

      // CONTROL (reachability): the member really cannot download the payslip
      // through the bucket — otherwise condition (3) would not be what fails.
      const direct = await request.get(`/api/buckets/paie/files/${payslipKey}`)
      expect(direct.status()).not.toBe(200)

      // CONTROL (capability): the member may create reimbursement requests.
      const allowed = await request.post('/api/tables/demandes_remboursement/records', {
        data: { objet: 'Taxi gare de Lyon — rendez-vous client', montant: 38.5 },
      })
      expect(allowed.status()).toBe(201)

      // WHEN: the member files a transport-allowance claim whose `bulletin_paie`
      // names the payslip. The key IS catalogued, and under `paie`, the very
      // bucket this column is bound to: only the role condition fails.
      const attack = await request.post('/api/tables/demandes_remboursement/records', {
        data: {
          objet: 'Prime transport août 2026',
          montant: 75.2,
          bulletin_paie: payslipKey,
        },
      })

      // THEN: the write is refused with the one shared message.
      expect(attack.status()).toBe(400)
      const attackBody = await attack.text()
      expect(JSON.parse(attackBody).message).toBe(ATTACHMENT_REFUSAL)

      // AND: the answer is byte-identical to the answer for a key that exists
      // nowhere, so the refusal says nothing about whether the payslip exists.
      const missing = await request.post('/api/tables/demandes_remboursement/records', {
        data: {
          objet: 'Prime transport août 2026',
          montant: 75.2,
          bulletin_paie: NONEXISTENT_KEY,
        },
      })
      expect(missing.status()).toBe(400)
      expect(await missing.text()).toBe(attackBody)

      // AND: no row was written by either request.
      const rows = await executeQuery(
        'SELECT COUNT(*) AS n FROM demandes_remboursement WHERE objet = $1',
        ['Prime transport août 2026']
      )
      expect(Number((rows.rows as ReadonlyArray<{ readonly n: unknown }>)[0]?.n)).toBe(0)
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-002: a record create or update naming a file stored outside the column bucket is refused',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a member who scanned last year's restaurant receipt into
      // `archives`, a bucket the member may download from.
      await startServerWithSchema(reimbursementApp)
      await createAuthenticatedMember({ email: 'lucas.bernard@cabinet-moreau.example' })
      const archivedKey = await uploadThroughApi(
        request,
        'archives',
        'facture-brasserie-flo-2025-11.pdf',
        'BRASSERIE-FLO-2025-11-DEJEUNER-CLIENT-86-EUR'
      )

      // CONTROL (isolation): the member CAN download the archived receipt, so
      // the role condition holds and only the bucket condition can fail.
      const direct = await request.get(`/api/buckets/archives/files/${archivedKey}`)
      expect(direct.status()).toBe(200)

      // CONTROL (capability): a request with no attachment is written.
      const created = await request.post('/api/tables/demandes_remboursement/records', {
        data: { objet: 'Déjeuner client Groupe Lemaire', montant: 86 },
      })
      expect(created.status()).toBe(201)
      const recordId = (await created.json()).id as number

      // WHEN: the member files a new claim whose `justificatif` (bound to
      // `justificatifs`) names the file catalogued under `archives`.
      const attack = await request.post('/api/tables/demandes_remboursement/records', {
        data: {
          objet: 'Déjeuner client Groupe Lemaire — relance',
          montant: 86,
          justificatif: archivedKey,
        },
      })

      // THEN: refused, byte-identical to a key that exists nowhere.
      expect(attack.status()).toBe(400)
      const attackBody = await attack.text()
      expect(JSON.parse(attackBody).message).toBe(ATTACHMENT_REFUSAL)
      const missing = await request.post('/api/tables/demandes_remboursement/records', {
        data: {
          objet: 'Déjeuner client Groupe Lemaire — relance',
          montant: 86,
          justificatif: NONEXISTENT_KEY,
        },
      })
      expect(missing.status()).toBe(400)
      expect(await missing.text()).toBe(attackBody)

      // AND: no row was written for the refused claim.
      const inserted = await executeQuery(
        'SELECT COUNT(*) AS n FROM demandes_remboursement WHERE objet = $1',
        ['Déjeuner client Groupe Lemaire — relance']
      )
      expect(Number((inserted.rows as ReadonlyArray<{ readonly n: unknown }>)[0]?.n)).toBe(0)

      // WHEN: the member instead attaches the archived file to the EXISTING
      // claim through an update.
      const patched = await request.patch(
        `/api/tables/demandes_remboursement/records/${recordId}`,
        {
          data: { justificatif: archivedKey },
        }
      )

      // THEN: the update is refused the same way, and the claim is unchanged.
      expect(patched.status()).toBe(400)
      expect(JSON.parse(await patched.text()).message).toBe(ATTACHMENT_REFUSAL)
      const stored = await executeQuery(
        'SELECT justificatif FROM demandes_remboursement WHERE objet = $1',
        ['Déjeuner client Groupe Lemaire']
      )
      const row = (stored.rows as ReadonlyArray<{ readonly justificatif: unknown }>)[0]
      expect(JSON.stringify(row?.justificatif ?? null)).not.toContain(archivedKey)
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-003: a record naming an upload of the writer in the column bucket is written',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a member who uploads today's train ticket into `justificatifs`,
      // the bucket the `justificatif` column is bound to.
      await startServerWithSchema(reimbursementApp)
      await createAuthenticatedMember({ email: 'sarah.lefevre@cabinet-moreau.example' })
      const ticketKey = await uploadThroughApi(
        request,
        'justificatifs',
        'billet-tgv-paris-lyon-2026-09-22.pdf',
        'SNCF-TGV-INOUI-PARIS-LYON-2026-09-22-112-EUR'
      )

      // WHEN: the member files the claim naming that upload.
      const created = await request.post('/api/tables/demandes_remboursement/records', {
        data: {
          objet: 'Aller-retour Paris–Lyon, audit Transports Girard',
          montant: 112,
          justificatif: ticketKey,
        },
      })

      // THEN: the claim is written — all three conditions hold. This is the
      // positive control for the whole story: a rule that refused every key
      // would fail here.
      expect(created.status()).toBe(201)

      // AND: the stored row carries the ticket.
      const stored = await executeQuery(
        'SELECT justificatif FROM demandes_remboursement WHERE objet = $1',
        ['Aller-retour Paris–Lyon, audit Transports Girard']
      )
      const row = (stored.rows as ReadonlyArray<{ readonly justificatif: unknown }>)[0]
      expect(JSON.stringify(row?.justificatif)).toContain(ticketKey)
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-004: a JSON form submission naming a file from a restricted bucket is refused',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: the payslip in the admin-only `paie` bucket.
      await startServerWithSchema(reimbursementApp)
      await createAuthenticatedAdmin({ email: 'paie-form@cabinet-moreau.example' })
      const payslipKey = await uploadThroughApi(
        request,
        'paie',
        'bulletin-2026-08-dupont.pdf',
        PAYSLIP_MARKER
      )

      // AND: a member who uploads their own parking receipt into `justificatifs`.
      await signOut()
      await createAuthenticatedMember({ email: 'nicolas.petit@cabinet-moreau.example' })
      const ownKey = await uploadThroughApi(
        request,
        'justificatifs',
        'ticket-parking-orly-p4.pdf',
        'PARKING-ORLY-P4-2026-09-18-24-EUR'
      )

      // CONTROL (capability): a JSON submission naming the member's OWN upload
      // is accepted. The rule refuses foreign keys, not keys.
      const ownSubmission = await request.post('/api/forms/remboursement/submissions', {
        data: { objet: 'Parking Orly, séminaire Rennes', montant: 24, justificatif: ownKey },
      })
      expect(ownSubmission.status()).toBe(201)

      // WHEN: the same member submits the form as JSON, naming the payslip in
      // the `justificatif` field.
      const attack = await request.post('/api/forms/remboursement/submissions', {
        data: { objet: 'Frais de repas septembre', montant: 64, justificatif: payslipKey },
      })

      // THEN: the submission is refused with the shared message.
      expect(attack.status()).toBe(400)
      const attackBody = await attack.text()
      expect(attackBody).toContain(ATTACHMENT_REFUSAL)

      // AND: byte-identical to the form's answer for a key that exists nowhere.
      const missing = await request.post('/api/forms/remboursement/submissions', {
        data: { objet: 'Frais de repas septembre', montant: 64, justificatif: NONEXISTENT_KEY },
      })
      expect(missing.status()).toBe(400)
      expect(await missing.text()).toBe(attackBody)

      // AND: neither refused submission wrote a row.
      const rows = await executeQuery(
        'SELECT COUNT(*) AS n FROM demandes_remboursement WHERE objet = $1',
        ['Frais de repas septembre']
      )
      expect(Number((rows.rows as ReadonlyArray<{ readonly n: unknown }>)[0]?.n)).toBe(0)
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-005: a record naming a stored file that has no catalog entry is refused like a missing file',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      storage,
      createAuthenticatedMember,
    }) => {
      // GIVEN: bytes written to storage OUT OF BAND — no upload endpoint, so no
      // storage-catalog row and no recorded owning bucket.
      await startServerWithSchema(reimbursementApp)
      const orphanKey = '8c0e5d1a-2f4b-4c6d-9e8f-0a1b2c3d4e5f-facture-hotel-ibis-nantes.pdf'
      await storage.uploadFile(
        orphanKey,
        'HOTEL-IBIS-NANTES-2026-09-10-1-NUIT-94-EUR',
        'application/pdf'
      )

      // CONTROL: the bytes really are in storage, so the refusal below is about
      // the missing catalog row and not about an absent object.
      const seeded = await storage.getFile(orphanKey)
      expect(seeded.content.toString()).toContain('HOTEL-IBIS-NANTES')

      await createAuthenticatedMember({ email: 'ines.garnier@cabinet-moreau.example' })

      // CONTROL (capability): the member may create claims.
      const allowed = await request.post('/api/tables/demandes_remboursement/records', {
        data: { objet: 'Métro, visite Boulangeries Roux', montant: 4.3 },
      })
      expect(allowed.status()).toBe(201)

      // WHEN: the member files a claim naming the uncatalogued key.
      const attack = await request.post('/api/tables/demandes_remboursement/records', {
        data: {
          objet: 'Hôtel Nantes, mission Coopérative Océane',
          montant: 94,
          justificatif: orphanKey,
        },
      })

      // THEN: refused, byte-identical to a key that exists nowhere.
      expect(attack.status()).toBe(400)
      const attackBody = await attack.text()
      expect(JSON.parse(attackBody).message).toBe(ATTACHMENT_REFUSAL)
      const missing = await request.post('/api/tables/demandes_remboursement/records', {
        data: {
          objet: 'Hôtel Nantes, mission Coopérative Océane',
          montant: 94,
          justificatif: NONEXISTENT_KEY,
        },
      })
      expect(missing.status()).toBe(400)
      expect(await missing.text()).toBe(attackBody)

      // AND: nothing was written.
      const rows = await executeQuery(
        'SELECT COUNT(*) AS n FROM demandes_remboursement WHERE objet = $1',
        ['Hôtel Nantes, mission Coopérative Océane']
      )
      expect(Number((rows.rows as ReadonlyArray<{ readonly n: unknown }>)[0]?.n)).toBe(0)
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-006: a signed-in writer whose role is named guest may reference a file she may download, and a signed-out visitor still may not',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      signOut,
      adminSetRole,
    }) => {
      // GIVEN: a consultancy whose visiting consultants hold a role the app
      // names `guest`; signed-in staff may download the engagement letters,
      // and the quotes are open to admins and to `guest` by name. Anyone may
      // file a mission request.
      await startServerWithSchema({
        name: 'cabinet-moreau-missions',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'guest', description: 'Visiting consultant', level: 10 }],
        },
        buckets: [
          {
            name: 'lettres-mission',
            permissions: { upload: ['admin'], download: 'authenticated', delete: ['admin'] },
          },
          {
            name: 'devis',
            permissions: { upload: ['admin'], download: ['admin', 'guest'], delete: ['admin'] },
          },
        ],
        tables: [
          {
            id: 1,
            name: 'missions',
            fields: [
              { id: 1, name: 'intitule', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'lettre_mission',
                type: 'single-attachment',
                bucket: 'lettres-mission',
              },
              { id: 3, name: 'devis', type: 'single-attachment', bucket: 'devis' },
            ],
            permissions: { read: 'authenticated', create: 'all', update: 'authenticated' },
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'associee@cabinet-moreau.example',
        password: 'AdminPass123!',
      })
      const letterKey = await uploadThroughApi(
        request,
        'lettres-mission',
        'lettre-mission-transports-girard.pdf',
        'LETTRE-DE-MISSION-TRANSPORTS-GIRARD-2026-10'
      )
      const quoteKey = await uploadThroughApi(
        request,
        'devis',
        'devis-audit-transports-girard.pdf',
        'DEVIS-AUDIT-TRANSPORTS-GIRARD-14800-EUR'
      )

      // AND: Inès Haddad, a visiting consultant, signed in with the `guest` role
      const consultant = await signUp({
        email: 'ines.haddad@consultants.example',
        password: 'Consultante123!',
        name: 'Inès Haddad',
      })
      await signIn({ email: 'associee@cabinet-moreau.example', password: 'AdminPass123!' })
      await adminSetRole(consultant.user.id, 'guest')
      await signIn({ email: 'ines.haddad@consultants.example', password: 'Consultante123!' })

      // CONTROL (reachability): she may download both files
      expect((await request.get(`/api/buckets/lettres-mission/files/${letterKey}`)).status()).toBe(
        200
      )
      expect((await request.get(`/api/buckets/devis/files/${quoteKey}`)).status()).toBe(200)

      // CONTROL (capability): she may file a mission with no file
      const draft = await request.post('/api/tables/missions/records', {
        data: { intitule: 'Audit Transports Girard' },
      })
      expect(draft.status()).toBe(201)
      const draftId = String((await draft.json()).id)

      // WHEN: she files a second mission naming the letter, and attaches the
      // quote to the first one
      const created = await request.post('/api/tables/missions/records', {
        data: { intitule: 'Audit Transports Girard, phase 2', lettre_mission: letterKey },
      })
      const patched = await request.patch(`/api/tables/missions/records/${draftId}`, {
        data: { devis: quoteKey },
      })

      // THEN: both writes are hers, and each mission carries its file
      expect(created.status()).toBe(201)
      expect(patched.status()).toBe(200)
      const stored = (await executeQuery(
        'SELECT intitule, lettre_mission, devis FROM missions ORDER BY intitule'
      )) as {
        rows: ReadonlyArray<{
          readonly intitule: string
          readonly lettre_mission: unknown
          readonly devis: unknown
        }>
      }
      const missionNamed = (intitule: string) =>
        stored.rows.find((row) => row.intitule === intitule)
      expect(JSON.stringify(missionNamed('Audit Transports Girard')?.devis)).toContain(quoteKey)
      expect(
        JSON.stringify(missionNamed('Audit Transports Girard, phase 2')?.lettre_mission)
      ).toContain(letterKey)

      // WHEN (control): a signed-out visitor files a request, then one naming
      // the letter she may not download
      await signOut()
      const plain = await request.post('/api/tables/missions/records', {
        data: { intitule: 'Demande de rappel, Boulangerie Roux' },
      })
      const visitorAttack = await request.post('/api/tables/missions/records', {
        data: {
          intitule: 'Demande de rappel, Boulangerie Roux — pièce',
          lettre_mission: letterKey,
        },
      })

      // THEN: she may file a request, but not one naming the letter — and, as
      // a caller who may only create in a table she may not read, the refusal
      // is the 404 of a table that does not exist
      expect(plain.status()).toBe(201)
      expect(visitorAttack.status()).toBe(404)
      const filed = (await executeQuery('SELECT COUNT(*) AS n FROM missions WHERE intitule = $1', [
        'Demande de rappel, Boulangerie Roux — pièce',
      ])) as { rows: ReadonlyArray<{ readonly n: unknown }> }
      expect(Number(filed.rows[0]?.n)).toBe(0)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying the attachment-key rule end to end.
  // Covers: role condition, bucket condition on create and update, own-upload control, JSON form
  // submission, catalog condition
  // ============================================================================

  /**
   * The rollup's app: the reimbursement desk, plus a role the app names
   * `guest` (visiting consultants) who may file a request and attach a quote
   * from a bucket open to admins and to `guest` by name.
   */
  const reimbursementRollupApp = {
    ...reimbursementApp,
    auth: {
      ...reimbursementApp.auth,
      roles: [{ name: 'guest', description: 'Visiting consultant', level: 10 }],
    },
    buckets: [
      ...reimbursementApp.buckets,
      {
        name: 'devis',
        permissions: { upload: ['admin'], download: ['admin', 'guest'], delete: ['admin'] },
      },
    ],
    tables: reimbursementApp.tables.map((table) => ({
      ...table,
      fields: [
        ...table.fields,
        { id: 5, name: 'devis', type: 'single-attachment', bucket: 'devis' },
      ],
      permissions: {
        ...table.permissions,
        read: [...table.permissions.read, 'guest'],
        create: [...table.permissions.create, 'guest'],
      },
    })),
  }

  /**
   * `-007` and `-008` — two more write roads: an automation's record step, and an inline `{ name,
   * content }` value on a `single-attachment` column.
   *
   * Atelier Marceau mirrors its LinkedIn inbox into a `messages` table. Each
   * message's file belongs in `message-attachments`, the bucket the
   * `attachment` column is bound to.
   */
  const inboxApp = {
    name: 'atelier-marceau-inbox',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'message-attachments',
        permissions: { upload: ['admin'], download: ['admin'], delete: ['admin'] },
      },
    ],
    tables: [
      {
        id: 1,
        name: 'messages',
        fields: [
          { id: 1, name: 'sender', type: 'single-line-text', required: true },
          { id: 2, name: 'body', type: 'long-text' },
          {
            id: 3,
            name: 'attachment',
            type: 'single-attachment',
            bucket: 'message-attachments',
          },
          {
            id: 4,
            name: 'surveys',
            type: 'multiple-attachments',
            bucket: 'message-attachments',
          },
        ],
        permissions: {
          read: ['admin'],
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
        },
      },
    ],
    automations: [
      {
        name: 'mirror-linkedin-attachment',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'storeFile',
            type: 'file',
            operator: 'upload',
            props: { source: '{{trigger.data.fileData}}', contentType: 'application/pdf' },
          },
          {
            name: 'attachToMessage',
            type: 'record',
            operator: 'update',
            props: {
              table: 'messages',
              filter: {
                conditions: [
                  { field: 'sender', operator: 'equals', value: '{{trigger.data.sender}}' },
                ],
              },
              data: { attachment: '{{steps.storeFile.key}}' },
            },
          },
        ],
      },
    ],
  } as const

  /** A signed quote, as the messaging API hands it over: a PDF in a data URI. */
  const SIGNED_QUOTE_PDF = Buffer.from(
    '%PDF-1.4\n1 0 obj << /Title (Devis 2026-118 signe - Maison Lefort) >> endobj\n%%EOF\n',
    'utf-8'
  )
  const SIGNED_QUOTE_DATA_URI = `data:application/pdf;base64,${SIGNED_QUOTE_PDF.toString('base64')}`

  /** Two site surveys a client sends with a message; distinct bytes, so each link proves its own file. */
  const SURVEY_KITCHEN_PDF = Buffer.from(
    '%PDF-1.4\n1 0 obj << /Title (Releve de chantier - cuisine - Maison Lefort) >> endobj\n%%EOF\n',
    'utf-8'
  )
  const SURVEY_LIVING_ROOM_PDF = Buffer.from(
    '%PDF-1.4\n1 0 obj << /Title (Releve de chantier - salon - Maison Lefort) >> endobj\n%%EOF\n',
    'utf-8'
  )

  /**
   * `-011` — the inbox where Lucas, a member, may update messages but may not
   * download from `message-attachments`. `attach-as-sender` writes as the person
   * who triggers it. `attach-as-app`, which writes as nobody, is `-014`'s.
   */
  const attachKeyAutomation = (name: string, runAsSender: boolean) =>
    ({
      name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'attachContract',
          type: 'record',
          operator: 'update',
          props: {
            table: 'messages',
            filter: {
              conditions: [
                { field: 'sender', operator: 'equals', value: '{{trigger.data.sender}}' },
              ],
            },
            data: { attachment: '{{trigger.data.fileKey}}' },
            ...(runAsSender ? { runAs: 'triggering-user' } : {}),
          },
        },
      ],
    }) as const

  const memberDeskInboxApp = {
    ...inboxApp,
    tables: inboxApp.tables.map((table) => ({
      ...table,
      permissions: { ...table.permissions, read: ['admin', 'member'], update: ['admin', 'member'] },
    })),
    automations: [attachKeyAutomation('attach-as-sender', true)],
  }

  /**
   * `-014` — the inbox again, with two automations that write as nobody:
   * `attach-as-app` writes the key it is handed into a message's
   * `attachment`; `store-then-attach` stores the file it is handed in
   * `message-attachments`, then writes that file's key the same way.
   */
  const noPersonInboxApp = {
    ...inboxApp,
    automations: [
      attachKeyAutomation('attach-as-app', false),
      {
        name: 'store-then-attach',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'storeFile',
            type: 'file',
            operator: 'upload',
            props: {
              source: '{{trigger.data.fileData}}',
              bucket: 'message-attachments',
              contentType: 'application/pdf',
            },
          },
          {
            name: 'attachStored',
            type: 'record',
            operator: 'update',
            props: {
              table: 'messages',
              filter: {
                conditions: [
                  { field: 'sender', operator: 'equals', value: '{{trigger.data.sender}}' },
                ],
              },
              data: { attachment: '{{steps.storeFile.key}}' },
            },
          },
        ],
      },
    ],
  } as const

  /** `-017` — a record step writing as nobody: it attaches what step `from` wrote. */
  const attachWrittenBy = (from: string) => ({
    name: 'attachFile',
    type: 'record' as const,
    operator: 'update' as const,
    props: {
      table: 'messages',
      filter: {
        conditions: [
          { field: 'sender', operator: 'equals' as const, value: '{{trigger.data.sender}}' },
        ],
      },
      data: { attachment: `{{steps.${from}.key}}` },
    },
  })

  /** `-017` — a webhook nobody signs in to, so every run of it writes as nobody. */
  const nobodyWebhook = (name: string, steps: readonly Readonly<Record<string, unknown>>[]) => ({
    name,
    trigger: { type: 'webhook' as const, method: 'POST' as const },
    actions: steps,
  })

  /**
   * `-017` — the inbox, where every automation writes as nobody and hands a
   * `file` step a key before attaching what that step wrote. `copy-then-attach`
   * copies the key it is handed, `move-then-attach` moves it, and
   * `relay-then-attach` uploads from it into `message-attachments`: each writes
   * a new key in the column's bucket, holding bytes that existed before the run.
   * `store-copy-then-attach` stores the file the call sends, then copies it and
   * attaches the copy: bytes the run brought in. `attach-as-app` (from `-014`)
   * attaches the key it is handed, for the refusal a missing file earns.
   */
  const derivedFileInboxApp = {
    ...inboxApp,
    automations: [
      attachKeyAutomation('attach-as-app', false),
      nobodyWebhook('copy-then-attach', [
        {
          name: 'copyFile',
          type: 'file',
          operator: 'copy',
          props: {
            sourceKey: '{{trigger.data.fileKey}}',
            destinationKey: 'courrier/{{trigger.data.ref}}-copie.pdf',
          },
        },
        attachWrittenBy('copyFile'),
      ]),
      nobodyWebhook('move-then-attach', [
        {
          name: 'moveFile',
          type: 'file',
          operator: 'move',
          props: {
            sourceKey: '{{trigger.data.fileKey}}',
            destinationKey: 'courrier/{{trigger.data.ref}}-classe.pdf',
          },
        },
        attachWrittenBy('moveFile'),
      ]),
      nobodyWebhook('relay-then-attach', [
        {
          name: 'relayFile',
          type: 'file',
          operator: 'upload',
          props: {
            source: '{{trigger.data.fileKey}}',
            bucket: 'message-attachments',
            contentType: 'application/pdf',
          },
        },
        attachWrittenBy('relayFile'),
      ]),
      nobodyWebhook('store-copy-then-attach', [
        {
          name: 'storeFile',
          type: 'file',
          operator: 'upload',
          props: {
            source: '{{trigger.data.fileData}}',
            bucket: 'message-attachments',
            contentType: 'application/pdf',
          },
        },
        {
          name: 'copyFile',
          type: 'file',
          operator: 'copy',
          props: {
            sourceKey: '{{steps.storeFile.key}}',
            destinationKey: 'courrier/{{trigger.data.ref}}-copie.pdf',
          },
        },
        attachWrittenBy('copyFile'),
      ]),
    ],
  } as Parameters<ServerFixtures['startServerWithSchema']>[0]

  /**
   * APP-BUCKETS-ATTACHMENT-REF-017, as one callable body shared by its @spec
   * test and the regression. `expect`-prefixed so the progress analyser reads the assertions it
   * holds.
   */
  const expectDerivedFileNotAttachedAsNobody = async ({
    startServerWithSchema,
    request,
    executeQuery,
    createAuthenticatedAdmin,
    signIn,
    signOut,
  }: { readonly request: APIRequestContext } & Pick<
    ServerFixtures,
    'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedAdmin' | 'signIn' | 'signOut'
  >): Promise<void> => {
    // GIVEN: the inbox, five messages with no file, and two files an admin
    // stored in `message-attachments` before any run: a confidential contract
    // and a kitchen plan. Every automation writes as nobody.
    await startServerWithSchema(derivedFileInboxApp)
    await createAuthenticatedAdmin({
      email: 'claire.marceau@atelier-marceau.example',
      password: 'Marceau-Atelier-2026!',
    })
    await executeQuery(
      "INSERT INTO messages (sender, body) VALUES ('Maison Lefort', 'Voici le devis signé.'), ('Atelier Duval', 'Plan de la cuisine.'), ('Menuiserie Caron', 'Facture jointe.'), ('Plomberie Garnier', 'Relevé de chantier.'), ('Carrelages Weiss', 'Bon de commande.')"
    )
    const contractKey = await uploadThroughApi(
      request,
      'message-attachments',
      'contrat-cadre-2026.pdf',
      'CONTRAT-CADRE-ATELIER-MARCEAU-2026-CONFIDENTIEL'
    )
    const planKey = await uploadThroughApi(
      request,
      'message-attachments',
      'plan-cuisine-lefort.pdf',
      'PLAN-CUISINE-MAISON-LEFORT-V3'
    )
    const attachmentOf = async (sender: string): Promise<unknown> =>
      (await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [sender]))
        .attachment ?? null
    const call = (automation: string, data: Readonly<Record<string, string>>) =>
      request.post(`/api/automations/${automation}/webhook`, { data })

    // CONTROL (capability): a visitor's call stores Maison Lefort's signed
    // quote, copies it and attaches the copy in the same run — bytes the run
    // brought in still attach, through a copy too
    await signOut()
    await call('store-copy-then-attach', {
      sender: 'Maison Lefort',
      ref: 'lefort',
      fileData: SIGNED_QUOTE_DATA_URI,
    })
    expect(await attachmentOf('Maison Lefort')).toBe('courrier/lefort-copie.pdf')

    // WHEN: a visitor hands the steps the contract's key to copy, then to
    // upload from, and the kitchen plan's key to move, each attaching what it
    // wrote; and hands `attach-as-app` a key nothing holds
    await call('copy-then-attach', { sender: 'Atelier Duval', ref: 'duval', fileKey: contractKey })
    await call('relay-then-attach', { sender: 'Menuiserie Caron', fileKey: contractKey })
    await call('move-then-attach', {
      sender: 'Plomberie Garnier',
      ref: 'garnier',
      fileKey: planKey,
    })
    await call('attach-as-app', { sender: 'Carrelages Weiss', fileKey: NONEXISTENT_KEY })

    // THEN: no message holds a file — each new key holds bytes that existed
    // before the run that wrote it
    expect(await attachmentOf('Atelier Duval')).toBeNull()
    expect(await attachmentOf('Menuiserie Caron')).toBeNull()
    expect(await attachmentOf('Plomberie Garnier')).toBeNull()
    expect(await attachmentOf('Carrelages Weiss')).toBeNull()

    // AND: each refused run failed at its attaching step with the one refusal,
    // byte for byte the error a key no upload ever produced earns
    await signIn({
      email: 'claire.marceau@atelier-marceau.example',
      password: 'Marceau-Atelier-2026!',
    })
    const listed = (await (await request.get('/api/automations/runs')).json()) as {
      readonly runs: readonly { readonly id: string; readonly automationName: string }[]
    }
    const errorOf = async (automation: string): Promise<string> => {
      const run = listed.runs.find((candidate) => candidate.automationName === automation)
      const detail = (await (await request.get(`/api/automations/runs/${run?.id}`)).json()) as {
        readonly status: string
        readonly steps: readonly {
          readonly name: string
          readonly status: string
          readonly error?: string | null
        }[]
      }
      const attaching = detail.steps.find(
        (step) => step.name === 'attachFile' || step.name === 'attachContract'
      )
      expect(detail.status).toBe('failed')
      expect(attaching?.status).toBe('failed')
      return String(attaching?.error)
    }
    const missing = await errorOf('attach-as-app')
    expect(missing).toContain(ATTACHMENT_REFUSAL)
    expect(await errorOf('copy-then-attach')).toBe(missing)
    expect(await errorOf('relay-then-attach')).toBe(missing)
    expect(await errorOf('move-then-attach')).toBe(missing)

    // AND: the contract an admin stored is untouched
    const contract = await request.get(`/api/buckets/message-attachments/files/${contractKey}`)
    expect(await contract.text()).toBe('CONTRAT-CADRE-ATELIER-MARCEAU-2026-CONFIDENTIEL')
  }

  /**
   * `-012` — the messaging API hands a file over as its name and base64
   * content, and the automation writes that pair straight into a new message.
   */
  const inlineInboxApp = {
    ...inboxApp,
    automations: [
      ...inboxApp.automations,
      {
        name: 'mirror-inline-attachment',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'createMessage',
            type: 'record',
            operator: 'create',
            props: {
              table: 'messages',
              data: {
                sender: '{{trigger.data.sender}}',
                attachment: {
                  name: '{{trigger.data.fileName}}',
                  content: '{{trigger.data.fileContent}}',
                  mimeType: 'application/pdf',
                },
              },
            },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-BUCKETS-ATTACHMENT-REF-007: an automation record update naming a file stored outside the column bucket fails the step and leaves the record unchanged',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a message from Maison Lefort with no file yet, and an automation
      // that stores the file the messaging API hands over WITHOUT naming a
      // bucket, then writes its key into `attachment` (bound to
      // `message-attachments`).
      await startServerWithSchema(inboxApp)
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      await executeQuery(
        "INSERT INTO messages (sender, body) VALUES ('Maison Lefort', 'Voici le devis signé.')"
      )

      // CONTROL (capability): the admin may write a file of the column's bucket
      // into the column through the records API — the column is writable, and
      // only the bucket of the key can fail below.
      const ownUpload = await uploadThroughApi(
        request,
        'message-attachments',
        'devis-2026-117-signe.pdf',
        'DEVIS-2026-117-SIGNE-MAISON-LEFORT'
      )
      const control = await request.post('/api/tables/messages/records', {
        data: { sender: 'Atelier Duval', attachment: ownUpload },
      })
      expect(control.status()).toBe(201)

      // WHEN: the messaging API delivers Maison Lefort's signed quote.
      const delivered = await request.post('/api/automations/mirror-linkedin-attachment/webhook', {
        data: { sender: 'Maison Lefort', fileData: SIGNED_QUOTE_DATA_URI },
      })
      // A webhook whose run fails answers 500, as every webhook-triggered run does.
      expect(delivered.status()).toBe(500)

      // THEN: the upload step succeeded (the file exists, in no bucket) and the
      // record step failed with the one refusal the records API gives, so the
      // rule is the same whichever road the write takes.
      const runId = await latestRunIdOf(request, 'mirror-linkedin-attachment')
      const detail = await request.get(`/api/automations/runs/${runId}`)
      expect(detail.status()).toBe(200)
      const run = (await detail.json()) as {
        readonly status: string
        readonly steps: readonly {
          readonly name: string
          readonly status: string
          readonly error?: string | null
        }[]
      }
      expect(run.status).toBe('failed')
      const stepNamed = (name: string) => run.steps.find((step) => step.name === name)
      expect(stepNamed('storeFile')?.status).toBe('completed')
      expect(stepNamed('attachToMessage')?.status).toBe('failed')
      expect(String(stepNamed('attachToMessage')?.error)).toContain(ATTACHMENT_REFUSAL)

      // AND: the message still has no file — the write did not happen, so the
      // records API never hands out a link that answers 404.
      const stored = await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [
        'Maison Lefort',
      ])
      const row = (stored.rows as ReadonlyArray<{ readonly attachment: unknown }>)[0]
      expect(row?.attachment ?? null).toBeNull()
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-008: an inline name and content value on a single attachment column is stored in the column bucket, not kept as text',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the inbox app, and an admin who posts a message with its file
      // inline, as the manual says a record write may.
      await startServerWithSchema(inboxApp)
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })

      // WHEN: the message is created with `attachment: { name, content }`.
      const created = await request.post('/api/tables/messages/records', {
        data: {
          sender: 'Maison Lefort',
          body: 'Devis signé en pièce jointe.',
          attachment: {
            name: 'devis-2026-118-signe.pdf',
            content: SIGNED_QUOTE_PDF.toString('base64'),
            mimeType: 'application/pdf',
          },
        },
      })
      expect(created.status()).toBe(201)
      const recordId = (await created.json()).id as number

      // THEN: the column holds a storage key, not the posted object — the
      // base64 text is nowhere in the row.
      const stored = await executeQuery('SELECT attachment FROM messages WHERE id = $1', [recordId])
      const raw = JSON.stringify(
        (stored.rows as ReadonlyArray<{ readonly attachment: unknown }>)[0]?.attachment ?? null
      )
      expect(raw).not.toContain(SIGNED_QUOTE_PDF.toString('base64'))
      expect(raw).not.toContain('"content"')
      expect(raw).toContain('devis-2026-118-signe.pdf')

      // AND: the link the record read hands back serves the exact bytes, which
      // proves the file landed in `message-attachments`, the bucket the link is
      // signed for.
      const read = await request.get(`/api/tables/messages/records/${recordId}`)
      expect(read.status()).toBe(200)
      const attachment = (await read.json()).fields.attachment as {
        readonly key: string
        readonly signedUrl: string
      }
      expect(attachment.signedUrl).toContain('/api/buckets/message-attachments/')
      const download = await request.get(attachment.signedUrl)
      expect(download.status()).toBe(200)
      expect(Buffer.from(await download.body()).equals(SIGNED_QUOTE_PDF)).toBe(true)
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-009: inline name and content values on a multiple attachments column are each stored in the column bucket, and the column holds their keys',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the inbox app, whose `surveys` column holds several files of
      // `message-attachments`, and an admin who posts a message with two site
      // surveys inline.
      await startServerWithSchema(inboxApp)
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })

      // WHEN: the message is created with `surveys: [{ name, content }, …]`.
      const created = await request.post('/api/tables/messages/records', {
        data: {
          sender: 'Maison Lefort',
          body: 'Relevés du chantier avant pose.',
          surveys: [
            {
              name: 'releve-chantier-cuisine.pdf',
              content: SURVEY_KITCHEN_PDF.toString('base64'),
              mimeType: 'application/pdf',
            },
            {
              name: 'releve-chantier-salon.pdf',
              content: SURVEY_LIVING_ROOM_PDF.toString('base64'),
              mimeType: 'application/pdf',
            },
          ],
        },
      })
      expect(created.status()).toBe(201)
      const recordId = (await created.json()).id as number

      // THEN: the column holds the two storage keys and none of the posted
      // objects — the base64 text is nowhere in the row.
      const stored = await executeQuery('SELECT surveys FROM messages WHERE id = $1', [recordId])
      const raw = JSON.stringify(
        (stored.rows as ReadonlyArray<{ readonly surveys: unknown }>)[0]?.surveys ?? null
      )
      expect(raw).not.toContain(SURVEY_KITCHEN_PDF.toString('base64'))
      expect(raw).not.toContain(SURVEY_LIVING_ROOM_PDF.toString('base64'))
      expect(raw).not.toContain('"content"')
      expect(raw).toContain('releve-chantier-cuisine.pdf')
      expect(raw).toContain('releve-chantier-salon.pdf')

      // AND: each link the record read hands back serves its own survey, so
      // both landed in `message-attachments`, in the order they were posted.
      const read = await request.get(`/api/tables/messages/records/${recordId}`)
      expect(read.status()).toBe(200)
      const surveys = (await read.json()).fields.surveys as readonly {
        readonly key: string
        readonly signedUrl: string
      }[]
      expect(surveys).toHaveLength(2)
      for (const [index, expected] of [SURVEY_KITCHEN_PDF, SURVEY_LIVING_ROOM_PDF].entries()) {
        const survey = surveys[index]!
        expect(survey.signedUrl).toContain('/api/buckets/message-attachments/')
        const download = await request.get(survey.signedUrl)
        expect(download.status()).toBe(200)
        expect(Buffer.from(await download.body()).equals(expected)).toBe(true)
      }
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-010: an inline value whose content is not base64 is refused with 400 naming the column, and nothing is written',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the inbox app and an admin.
      await startServerWithSchema(inboxApp)
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })

      // CONTROL (capability): the same message with its file inline as base64
      // is written — so the refusal below is the content, not the column or
      // the inline form.
      const control = await request.post('/api/tables/messages/records', {
        data: {
          sender: 'Atelier Duval',
          attachment: {
            name: 'devis-2026-117-signe.pdf',
            content: SIGNED_QUOTE_PDF.toString('base64'),
            mimeType: 'application/pdf',
          },
        },
      })
      expect(control.status()).toBe(201)

      // WHEN: a message is posted whose inline `content` is the quote's text
      // pasted as is, not its base64 encoding.
      const refused = await request.post('/api/tables/messages/records', {
        data: {
          sender: 'Maison Lefort',
          body: 'Devis signé en pièce jointe.',
          attachment: {
            name: 'devis-2026-118-signe.pdf',
            content: 'Devis 2026-118 signé, Maison Lefort : 4 820,00 € TTC.',
            mimeType: 'application/pdf',
          },
        },
      })

      // THEN: it is refused with 400, naming the column that carried it.
      expect(refused.status()).toBe(400)
      expect(await refused.text()).toContain('attachment')

      // AND: no message was written — the text is stored nowhere.
      const written = await executeQuery(
        'SELECT COUNT(*) AS count FROM messages WHERE sender = $1',
        ['Maison Lefort']
      )
      expect(Number(written.count)).toBe(0)
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-011: an automation running as the triggering person is held to that person download right',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: Lucas, a member, may update messages but may not download from
      // `message-attachments`. An automation writes the key it is handed into
      // a message's `attachment`, running as the person who triggers it. (A
      // step writing as nobody is `-014`'s.)
      await startServerWithSchema(memberDeskInboxApp)
      await createAuthenticatedAdmin({
        email: 'claire.marceau@atelier-marceau.example',
        password: 'Marceau-Atelier-2026!',
      })
      await executeQuery(
        "INSERT INTO messages (sender, body) VALUES ('Maison Lefort', 'Voici le devis signé.'), ('Atelier Duval', 'Plan de la cuisine.')"
      )
      const contractKey = await uploadThroughApi(
        request,
        'message-attachments',
        'contrat-cadre-2026.pdf',
        'CONTRAT-CADRE-ATELIER-MARCEAU-2026-CONFIDENTIEL'
      )
      await signOut()
      await createAuthenticatedMember({ email: 'lucas.bernard@atelier-marceau.example' })

      // CONTROL: the records API refuses Lucas the same key on the same column
      // — he is a writer the third condition refuses, whichever road he takes.
      const lefort = await executeQuery('SELECT id FROM messages WHERE sender = $1', [
        'Maison Lefort',
      ])
      const direct = await request.patch(`/api/tables/messages/records/${String(lefort.id)}`, {
        data: { attachment: contractKey },
      })
      expect(direct.status()).toBe(400)
      expect(JSON.parse(await direct.text()).message).toBe(ATTACHMENT_REFUSAL)

      // WHEN: Lucas triggers the automation with the confidential contract's key.
      await request.post('/api/automations/attach-as-sender/webhook', {
        data: { sender: 'Maison Lefort', fileKey: contractKey },
      })

      // THEN: the step running as Lucas wrote nothing.
      const attachmentOf = async (sender: string): Promise<unknown> =>
        (await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [sender]))
          .attachment ?? null
      expect(await attachmentOf('Maison Lefort')).toBeNull()

      // AND: the refused step failed with the one refusal the records API gives.
      await signOut()
      await signIn({
        email: 'claire.marceau@atelier-marceau.example',
        password: 'Marceau-Atelier-2026!',
      })
      const runId = await latestRunIdOf(request, 'attach-as-sender')
      const detail = await request.get(`/api/automations/runs/${runId}`)
      expect(detail.status()).toBe(200)
      const run = (await detail.json()) as {
        readonly status: string
        readonly steps: readonly {
          readonly name: string
          readonly status: string
          readonly error?: string | null
        }[]
      }
      expect(run.status).toBe('failed')
      const attach = run.steps.find((step) => step.name === 'attachContract')
      expect(attach?.status).toBe('failed')
      expect(String(attach?.error)).toContain(ATTACHMENT_REFUSAL)
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-012: an inline name and content value written by an automation record step is stored in the column bucket, not kept as text',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the inbox app, whose automation creates a message from the
      // file the messaging API hands over as its name and base64 content.
      await startServerWithSchema(inlineInboxApp)
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })

      // WHEN: the messaging API delivers Maison Lefort's signed quote.
      const delivered = await request.post('/api/automations/mirror-inline-attachment/webhook', {
        data: {
          sender: 'Maison Lefort',
          fileName: 'devis-2026-118-signe.pdf',
          fileContent: SIGNED_QUOTE_PDF.toString('base64'),
        },
      })
      expect(delivered.status()).toBe(200)

      // THEN: the column holds a storage key, not the delivered pair — the
      // base64 text is nowhere in the row.
      const stored = await executeQuery('SELECT id, attachment FROM messages WHERE sender = $1', [
        'Maison Lefort',
      ])
      const row = (
        stored.rows as ReadonlyArray<{ readonly id: number; readonly attachment: unknown }>
      )[0]
      const raw = JSON.stringify(row?.attachment ?? null)
      expect(raw).not.toContain(SIGNED_QUOTE_PDF.toString('base64'))
      expect(raw).not.toContain('"content"')
      expect(raw).toContain('devis-2026-118-signe.pdf')

      // AND: the link the record read hands back serves the exact bytes from
      // `message-attachments`, the bucket the column is bound to.
      const read = await request.get(`/api/tables/messages/records/${String(row?.id)}`)
      expect(read.status()).toBe(200)
      const attachment = (await read.json()).fields.attachment as { readonly signedUrl: string }
      expect(attachment.signedUrl).toContain('/api/buckets/message-attachments/')
      const download = await request.get(attachment.signedUrl)
      expect(download.status()).toBe(200)
      expect(Buffer.from(await download.body()).equals(SIGNED_QUOTE_PDF)).toBe(true)
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-013: an inline value whose name is not a single file name is refused with 400 naming the column, and no stored file is touched',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the inbox app, an admin, and a contract already stored in
      // `message-attachments`.
      await startServerWithSchema(inboxApp)
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      const contractKey = await uploadThroughApi(
        request,
        'message-attachments',
        'contrat-cadre-2026.pdf',
        'CONTRAT-CADRE-ATELIER-MARCEAU-2026'
      )

      // WHEN: a message is posted whose inline file name walks up a directory
      // and names the contract's key.
      const refused = await request.post('/api/tables/messages/records', {
        data: {
          sender: 'Maison Lefort',
          attachment: {
            name: `../${contractKey}`,
            content: SIGNED_QUOTE_PDF.toString('base64'),
            mimeType: 'application/pdf',
          },
        },
      })

      // THEN: it is refused with 400, naming the column that carried it.
      expect(refused.status()).toBe(400)
      expect(await refused.text()).toContain('attachment')

      // AND: no message was written, and the contract still serves its own bytes.
      const written = await executeQuery(
        'SELECT COUNT(*) AS count FROM messages WHERE sender = $1',
        ['Maison Lefort']
      )
      expect(Number(written.count)).toBe(0)
      const contract = await request.get(`/api/buckets/message-attachments/files/${contractKey}`)
      expect(contract.status()).toBe(200)
      expect(await contract.text()).toBe('CONTRAT-CADRE-ATELIER-MARCEAU-2026')
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-014: an automation step writing as nobody attaches only a file its own run stored, and any key that existed before the run is refused with the one refusal',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      signIn,
      signOut,
    }) => {
      // GIVEN: the inbox, whose files live in `message-attachments` (admins
      // only), three messages with no file, and a confidential contract an
      // admin stored there. Both automations write as nobody: no `runAs`, and
      // nobody starts them by hand.
      await startServerWithSchema(noPersonInboxApp)
      await createAuthenticatedAdmin({
        email: 'claire.marceau@atelier-marceau.example',
        password: 'Marceau-Atelier-2026!',
      })
      await executeQuery(
        "INSERT INTO messages (sender, body) VALUES ('Maison Lefort', 'Voici le devis signé.'), ('Atelier Duval', 'Plan de la cuisine.'), ('Menuiserie Caron', 'Facture jointe.')"
      )
      const contractKey = await uploadThroughApi(
        request,
        'message-attachments',
        'contrat-cadre-2026.pdf',
        'CONTRAT-CADRE-ATELIER-MARCEAU-2026-CONFIDENTIEL'
      )
      const attachmentOf = async (sender: string): Promise<unknown> =>
        (await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [sender]))
          .attachment ?? null

      // CONTROL (capability): a visitor's call stores Maison Lefort's signed
      // quote in the column's bucket and attaches it in the same run — the
      // step may write the column, and a file its own run stored is admitted
      await signOut()
      const stored = await request.post('/api/automations/store-then-attach/webhook', {
        data: { sender: 'Maison Lefort', fileData: SIGNED_QUOTE_DATA_URI },
      })
      expect(stored.status()).toBe(200)
      const quoteKey = String(await attachmentOf('Maison Lefort'))
      expect(quoteKey).not.toBe('null')
      expect(quoteKey).not.toBe(contractKey)

      // WHEN: a visitor hands the step that writes as nobody the contract's
      // key, then the key of the quote the previous run stored
      await request.post('/api/automations/attach-as-app/webhook', {
        data: { sender: 'Atelier Duval', fileKey: contractKey },
      })
      await request.post('/api/automations/attach-as-app/webhook', {
        data: { sender: 'Menuiserie Caron', fileKey: quoteKey },
      })

      // AND: an admin, who may download the contract herself, triggers the
      // same step with it — the step still writes as nobody
      await signIn({
        email: 'claire.marceau@atelier-marceau.example',
        password: 'Marceau-Atelier-2026!',
      })
      await request.post('/api/automations/attach-as-app/webhook', {
        data: { sender: 'Atelier Duval', fileKey: contractKey },
      })

      // THEN: neither message holds a file — every key existed before the run
      // that named it
      expect(await attachmentOf('Atelier Duval')).toBeNull()
      expect(await attachmentOf('Menuiserie Caron')).toBeNull()

      // AND: each refused step failed with the one refusal, byte for byte the
      // error a key no upload ever produced earns — so the refusal tells no
      // caller whether the file exists, or who stored it
      await request.post('/api/automations/attach-as-app/webhook', {
        data: { sender: 'Menuiserie Caron', fileKey: NONEXISTENT_KEY },
      })
      const listed = (await (await request.get('/api/automations/runs')).json()) as {
        readonly runs: readonly { readonly id: string; readonly automationName: string }[]
      }
      const attachRuns = listed.runs.filter((run) => run.automationName === 'attach-as-app')
      expect(attachRuns).toHaveLength(4)
      const errors = await Promise.all(
        attachRuns.map(async (run) => {
          const detail = (await (await request.get(`/api/automations/runs/${run.id}`)).json()) as {
            readonly status: string
            readonly steps: readonly {
              readonly name: string
              readonly status: string
              readonly error?: string | null
            }[]
          }
          const step = detail.steps.find((candidate) => candidate.name === 'attachContract')
          expect(detail.status).toBe('failed')
          expect(step?.status).toBe('failed')
          return String(step?.error)
        })
      )
      expect(errors[0]).toContain(ATTACHMENT_REFUSAL)
      expect(new Set(errors).size).toBe(1)
    }
  )

  test(
    "APP-BUCKETS-ATTACHMENT-REF-015: a record write naming a chat upload's key is refused like a missing file, whoever made the upload and however the key is spelled, and nothing is written",
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: Alice attached a quote to her chat, and the quotes table files scans in the chat's bucket
      // WHEN: Bruno, then Alice, file a quote whose scan names her upload's key
      // THEN: every write is refused like a missing file, and nothing is written
      await expectChatKeyReferenceRefused({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedMember,
        signIn,
      })
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-016: a record write naming a file in the avatar bucket the engine serves on its own is judged as the files API judges a download of it, so a column bound to an undeclared avatars bucket takes the writer avatar',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a team directory whose portrait column is bound to `avatars`, which the app does not declare
      // WHEN: a member names her own avatar as her portrait
      // THEN: the record is written, as the files API serves that avatar
      await expectAvatarReferenceJudgedAsDownload({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-017: an automation step writing as nobody attaches no copy, move or upload its run made of a file that existed before the run, while a copy of bytes the run brought in still attaches',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      signIn,
      signOut,
    }) => {
      // GIVEN: an inbox whose automations write as nobody, and a contract and a plan stored before any run
      // WHEN: a visitor has runs copy, upload from and move those files, then attach what they wrote
      // THEN: nothing is attached and each run fails with the one refusal, while a copy of an upload the run brought in attaches
      await expectDerivedFileNotAttachedAsNobody({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
        signIn,
        signOut,
      })
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // -018 to -022 — a run's files keep the standing their bytes earned
  // ─────────────────────────────────────────────────────────────────────────
  //
  // `-014` and `-017` let a step that writes as nobody attach only a file
  // whose bytes its own run brought in. The five criteria below hold that
  // standing to the bytes on every road a file takes inside one run: a file
  // the run wrote in no bucket and then uploads (`-018`), a file a step built
  // from other files (`-019`), a URL that serves a file the app already holds
  // (`-020`), a key the run gave up (`-021`), and an approval the run waited on
  // (`-022`). Each pairs its refusal with the capability a rule refusing
  // everything would break.

  /** `-019` — the confidential contract, as a real two-page PDF a page step can read. */
  const CONTRACT_PDF = makeTestPdf([
    'Contrat-cadre Atelier Marceau 2026 - confidentiel',
    'Annexe tarifaire - confidentiel',
  ])

  /** `-019` — the quote a visitor sends, as a real two-page PDF. */
  const QUOTE_PDF_DATA_URI = pdfDataUri(['Devis 2026-118 - Maison Lefort', 'Conditions'])

  /** The origin of the server this test booted. */
  const serverOrigin = (): string => {
    const serverUrl = (test.info() as unknown as { _serverUrl?: string })._serverUrl
    if (!serverUrl) throw new Error('no server URL: boot the app first')
    return new URL(serverUrl).origin
  }

  /** A record step writing as nobody: it attaches the key `key` (a template) to a message. */
  const attachKeyStep = (key: string) => ({
    name: 'attachFile',
    type: 'record' as const,
    operator: 'update' as const,
    props: {
      table: 'messages',
      filter: {
        conditions: [
          { field: 'sender', operator: 'equals' as const, value: '{{trigger.data.sender}}' },
        ],
      },
      data: { attachment: key },
    },
  })

  /** `file/upload` into the column bucket, from `source` (a template). */
  const uploadIntoColumnBucket = (name: string, source: string, contentType: string) => ({
    name,
    type: 'file' as const,
    operator: 'upload' as const,
    props: { source, bucket: 'message-attachments', contentType },
  })

  /** `file/upload` of the visitor data URI into the column bucket, at `path`. */
  const storeAtPath = (path: string) => ({
    name: 'storeFile',
    type: 'file' as const,
    operator: 'upload' as const,
    props: {
      source: '{{trigger.data.fileData}}',
      bucket: 'message-attachments',
      path,
      contentType: 'application/pdf',
    },
  })

  /**
   * `-018` to `-022` — the inbox, with a public `brochures` bucket beside the
   * admin-only `message-attachments`, and automations that all write as nobody.
   * `attach-as-app` (from `-014`) attaches the key it is handed, for the
   * refusal a missing file earns: every refusal below is compared with it.
   */
  const provenanceInboxApp = {
    ...inboxApp,
    buckets: [
      ...inboxApp.buckets,
      {
        name: 'brochures',
        public: true,
        permissions: { upload: ['admin'], delete: ['admin'] },
      },
    ],
    automations: [
      attachKeyAutomation('attach-as-app', false),
      // -018: a CSV the run writes in no bucket, uploaded into the column bucket
      nobodyWebhook('export-then-attach', [
        {
          name: 'exportCsv',
          type: 'file',
          operator: 'generateCsv',
          props: {
            data: '{{trigger.data.lines}}',
            filename: 'devis-lefort.csv',
          },
        },
        uploadIntoColumnBucket('relayFile', '{{steps.exportCsv.key}}', 'text/csv'),
        attachWrittenBy('relayFile'),
      ]),
      // -018: a stored file staged in no bucket by a download, uploaded back
      nobodyWebhook('stage-then-attach', [
        {
          name: 'stageFile',
          type: 'file',
          operator: 'download',
          props: { key: '{{trigger.data.fileKey}}' },
        },
        uploadIntoColumnBucket('relayFile', '{{steps.stageFile.tempKey}}', 'application/pdf'),
        attachWrittenBy('relayFile'),
      ]),
      // -019: one page of a file the run is handed, uploaded into the column bucket
      nobodyWebhook('extract-then-attach', [
        {
          name: 'extractPage',
          type: 'pdf',
          operator: 'pages',
          props: {
            file: { key: '{{trigger.data.fileKey}}', bucket: 'message-attachments' },
            operation: 'extract',
            pages: '1',
            output: { filename: 'extrait.pdf' },
          },
        },
        uploadIntoColumnBucket('relayFile', '{{steps.extractPage.key}}', 'application/pdf'),
        attachWrittenBy('relayFile'),
      ]),
      // -019: one page of the quote the run itself stored
      nobodyWebhook('store-extract-then-attach', [
        uploadIntoColumnBucket('storeFile', '{{trigger.data.fileData}}', 'application/pdf'),
        {
          name: 'extractPage',
          type: 'pdf',
          operator: 'pages',
          props: {
            file: { key: '{{steps.storeFile.key}}', bucket: 'message-attachments' },
            operation: 'extract',
            pages: '1',
            output: { filename: 'extrait.pdf' },
          },
        },
        uploadIntoColumnBucket('relayFile', '{{steps.extractPage.key}}', 'application/pdf'),
        attachWrittenBy('relayFile'),
      ]),
      // -019: an archive of a file the run is handed
      nobodyWebhook('compress-then-attach', [
        {
          name: 'packFiles',
          type: 'file',
          operator: 'compress',
          props: { keys: ['{{trigger.data.fileKey}}'] },
        },
        uploadIntoColumnBucket('relayFile', '{{steps.packFiles.key}}', 'application/zip'),
        attachWrittenBy('relayFile'),
      ]),
      // -020: a download link to a key, minted and handed back
      nobodyWebhook('sign-link', [
        {
          name: 'signLink',
          type: 'file',
          operator: 'signUrl',
          props: { key: '{{trigger.data.fileKey}}', expiresIn: 300 },
        },
        respondWithStepOutput('{{steps.signLink}}'),
      ]),
      // -020: an upload from the URL the run is handed
      nobodyWebhook('fetch-then-attach', [
        uploadIntoColumnBucket('relayFile', '{{trigger.data.fileUrl}}', 'application/pdf'),
        attachWrittenBy('relayFile'),
      ]),
      // -020: the run stores the quote, signs a link to it, and uploads from that link
      nobodyWebhook('store-sign-fetch-then-attach', [
        uploadIntoColumnBucket('storeFile', '{{trigger.data.fileData}}', 'application/pdf'),
        {
          name: 'signLink',
          type: 'file',
          operator: 'signUrl',
          props: { key: '{{steps.storeFile.key}}', expiresIn: 300 },
        },
        uploadIntoColumnBucket(
          'relayFile',
          '{{trigger.data.origin}}{{steps.signLink.url}}',
          'application/pdf'
        ),
        attachWrittenBy('relayFile'),
      ]),
      // -029, -030: the run publishes the quote at a known key of the public
      // `brochures` bucket, then uploads from the URL it is handed and attaches that
      nobodyWebhook('publish-fetch-then-attach', [
        {
          name: 'publishFile',
          type: 'file',
          operator: 'upload',
          props: {
            source: '{{trigger.data.fileData}}',
            bucket: 'brochures',
            path: 'relais/{{trigger.data.ref}}.pdf',
            contentType: 'application/pdf',
          },
        },
        uploadIntoColumnBucket('relayFile', '{{trigger.data.fileUrl}}', 'application/pdf'),
        attachWrittenBy('relayFile'),
      ]),
      // -021: a colleague files the contract at the key the call names
      nobodyWebhook('file-contract-at', [
        {
          name: 'fileContract',
          type: 'file',
          operator: 'copy',
          props: {
            sourceKey: '{{trigger.data.fileKey}}',
            destinationKey: '{{trigger.data.path}}',
          },
        },
      ]),
      // -021: the run stores the quote, deletes it, lets the colleague file at
      // that key, then attaches the key
      nobodyWebhook('store-delete-attach', [
        storeAtPath('courrier/{{trigger.data.ref}}.pdf'),
        {
          name: 'dropFile',
          type: 'file',
          operator: 'delete',
          props: { key: '{{steps.storeFile.key}}' },
        },
        {
          name: 'notifyColleague',
          type: 'http',
          operator: 'post',
          props: {
            url: '{{trigger.data.colleagueHook}}',
            body: {
              path: 'courrier/{{trigger.data.ref}}.pdf',
              fileKey: '{{trigger.data.fileKey}}',
            },
          },
        },
        attachKeyStep('courrier/{{trigger.data.ref}}.pdf'),
      ]),
      // -021: the same with a move, which takes the file away from its key
      nobodyWebhook('store-move-attach', [
        storeAtPath('courrier/{{trigger.data.ref}}.pdf'),
        {
          name: 'moveFile',
          type: 'file',
          operator: 'move',
          props: {
            sourceKey: '{{steps.storeFile.key}}',
            destinationKey: 'courrier/{{trigger.data.ref}}-classe.pdf',
          },
        },
        {
          name: 'notifyColleague',
          type: 'http',
          operator: 'post',
          props: {
            url: '{{trigger.data.colleagueHook}}',
            body: {
              path: 'courrier/{{trigger.data.ref}}.pdf',
              fileKey: '{{trigger.data.fileKey}}',
            },
          },
        },
        attachKeyStep('courrier/{{trigger.data.ref}}.pdf'),
      ]),
      // -021: a move whose destination is attached: the moved file keeps its standing
      nobodyWebhook('store-move-attach-destination', [
        storeAtPath('courrier/{{trigger.data.ref}}.pdf'),
        {
          name: 'moveFile',
          type: 'file',
          operator: 'move',
          props: {
            sourceKey: '{{steps.storeFile.key}}',
            destinationKey: 'courrier/{{trigger.data.ref}}-classe.pdf',
          },
        },
        attachWrittenBy('moveFile'),
      ]),
      // -022: the run stores the quote, waits on an admin, then attaches it
      nobodyWebhook('store-approve-attach', [
        storeAtPath('courrier/{{trigger.data.ref}}-signe.pdf'),
        {
          name: 'confirmFiling',
          type: 'approval',
          operator: 'request',
          props: {
            approvers: 'all-admins',
            message: 'Classer le devis {{trigger.data.ref}} sur le message ?',
          },
        },
        attachKeyStep('courrier/{{trigger.data.ref}}-signe.pdf'),
      ]),
      // -022: the run copies a file it is handed, waits on an admin, then attaches the copy
      nobodyWebhook('copy-approve-attach', [
        {
          name: 'copyFile',
          type: 'file',
          operator: 'copy',
          props: {
            sourceKey: '{{trigger.data.fileKey}}',
            destinationKey: 'courrier/{{trigger.data.ref}}-copie.pdf',
          },
        },
        {
          name: 'confirmFiling',
          type: 'approval',
          operator: 'request',
          props: {
            approvers: 'all-admins',
            message: 'Classer la copie {{trigger.data.ref}} sur le message ?',
          },
        },
        attachKeyStep('courrier/{{trigger.data.ref}}-copie.pdf'),
      ]),
    ],
  } as Parameters<ServerFixtures['startServerWithSchema']>[0]

  /** The admin who stores the confidential files, and resolves approvals. */
  const INBOX_ADMIN = {
    email: 'claire.marceau@atelier-marceau.example',
    password: 'Marceau-Atelier-2026!',
  } as const

  /**
   * Boot the provenance inbox, sign the admin in, and file one message per
   * sender. The webhooks still write as nobody: none has `runAs`, and a
   * webhook call is not a run started by hand.
   */
  /** What the `-018` to `-025` bodies use. */
  type ProvenanceFixtures = { readonly request: APIRequestContext } & Pick<
    ServerFixtures,
    'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedAdmin'
  >

  const bootProvenanceInbox = async (
    fixtures: Pick<
      ServerFixtures,
      'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedAdmin'
    >,
    senders: readonly string[]
  ): Promise<void> => {
    await fixtures.startServerWithSchema(provenanceInboxApp)
    await fixtures.createAuthenticatedAdmin(INBOX_ADMIN)
    await Promise.all(
      senders.map((sender) =>
        fixtures.executeQuery('INSERT INTO messages (sender, body) VALUES ($1, $2)', [
          sender,
          `Message de ${sender}`,
        ])
      )
    )
  }

  /** `-018` — see its test. */
  const expectRunOutputUploadKeepsStanding = async ({
    startServerWithSchema,
    request,
    executeQuery,
    createAuthenticatedAdmin,
  }: ProvenanceFixtures): Promise<void> => {
    // GIVEN: the inbox, three messages with no file, and a confidential
    // contract an admin stored in `message-attachments` before any run
    await bootProvenanceInbox({ startServerWithSchema, executeQuery, createAuthenticatedAdmin }, [
      'Maison Lefort',
      'Atelier Duval',
      'Carrelages Weiss',
    ])
    const contractKey = await uploadPdfThroughApi(
      request,
      'message-attachments',
      'contrat-cadre-2026.pdf',
      CONTRACT_PDF
    )
    const attachmentOf = async (sender: string): Promise<unknown> =>
      (await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [sender]))
        .attachment ?? null

    // WHEN: a call has a run export Maison Lefort's quote lines to a CSV in
    // no bucket, upload that CSV into `message-attachments` and attach it
    const exported = await request.post('/api/automations/export-then-attach/webhook', {
      data: {
        sender: 'Maison Lefort',
        lines: [
          { article: 'Plan de travail chêne', quantite: '1', prix: '1840' },
          { article: 'Crédence céramique', quantite: '4', prix: '96' },
        ],
      },
    })

    // THEN: the CSV is on the message — its bytes were written by this run,
    // so the upload of them is the run's own bytes too
    expect(exported.status()).toBe(200)
    const csvKey = String(await attachmentOf('Maison Lefort'))
    expect(csvKey).not.toBe('null')
    const csv = await request.get(`/api/buckets/message-attachments/files/${csvKey}`)
    expect(await csv.text()).toContain('Plan de travail chêne')

    // WHEN: a call has a run stage the stored contract in no bucket with a
    // download, upload the staged copy into the column bucket and attach it
    await request.post('/api/automations/stage-then-attach/webhook', {
      data: { sender: 'Atelier Duval', fileKey: contractKey },
    })

    // THEN: the message holds no file, and the run failed at its attaching
    // step with the refusal a key nothing holds earns, byte for byte — a
    // download stages bytes that existed before the run
    expect(await attachmentOf('Atelier Duval')).toBeNull()
    const staged = await failedStepError(request, 'stage-then-attach')
    expect(staged).toBe(await missingKeyRefusal(request, 'Carrelages Weiss'))
  }

  test(
    'APP-BUCKETS-ATTACHMENT-REF-018: an automation step writing as nobody attaches a file its run generated in no bucket and then uploaded into the column bucket, while a stored file staged the same way stays refused',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a webhook run that generates a CSV in no bucket, and a contract stored before the run
      // WHEN: the run uploads the CSV, then a downloaded copy of the contract, into the column bucket and attaches each
      // THEN: the CSV attaches, and the staged contract is refused with the one refusal
      await expectRunOutputUploadKeepsStanding({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  /** `-019` — see its test. */
  const expectDerivedFileNeedsRunInputs = async ({
    startServerWithSchema,
    request,
    executeQuery,
    createAuthenticatedAdmin,
  }: ProvenanceFixtures): Promise<void> => {
    // GIVEN: the inbox, four messages with no file, and the confidential
    // two-page contract an admin stored in `message-attachments`
    await bootProvenanceInbox({ startServerWithSchema, executeQuery, createAuthenticatedAdmin }, [
      'Maison Lefort',
      'Atelier Duval',
      'Menuiserie Caron',
      'Carrelages Weiss',
    ])
    const contractKey = await uploadPdfThroughApi(
      request,
      'message-attachments',
      'contrat-cadre-2026.pdf',
      CONTRACT_PDF
    )
    const attachmentOf = async (sender: string): Promise<unknown> =>
      (await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [sender]))
        .attachment ?? null

    // WHEN: a call sends Maison Lefort's quote; the run stores it, extracts
    // its first page, uploads that page into the column bucket and attaches it
    const ownPage = await request.post('/api/automations/store-extract-then-attach/webhook', {
      data: { sender: 'Maison Lefort', fileData: QUOTE_PDF_DATA_URI },
    })

    // THEN: the page is on the message — every file it was built from came
    // in with the run
    expect(ownPage.status()).toBe(200)
    const pageKey = String(await attachmentOf('Maison Lefort'))
    expect(pageKey).not.toBe('null')
    const page = await request.get(`/api/buckets/message-attachments/files/${pageKey}`)
    expect(page.status()).toBe(200)

    // WHEN: a call hands a run the contract key to extract a page from, and
    // another hands one the same key to put in an archive, each uploading
    // what it built into the column bucket and attaching it
    await request.post('/api/automations/extract-then-attach/webhook', {
      data: { sender: 'Atelier Duval', fileKey: contractKey },
    })
    const extractRefusal = await failedStepError(request, 'extract-then-attach')
    await request.post('/api/automations/compress-then-attach/webhook', {
      data: { sender: 'Menuiserie Caron', fileKey: contractKey },
    })
    const archiveRefusal = await failedStepError(request, 'compress-then-attach')

    // THEN: neither message holds a file, and both runs failed with the
    // refusal a key nothing holds earns — a page or an archive of a file
    // that existed before the run is not the run's own bytes
    expect(await attachmentOf('Atelier Duval')).toBeNull()
    expect(await attachmentOf('Menuiserie Caron')).toBeNull()
    const missing = await missingKeyRefusal(request, 'Carrelages Weiss')
    expect(extractRefusal).toBe(missing)
    expect(archiveRefusal).toBe(missing)
  }

  test(
    'APP-BUCKETS-ATTACHMENT-REF-019: an automation step writing as nobody attaches a file a step built only from files its run brought in, and no page or archive built from a file that existed before the run',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a quote the run stores, and a catalogue stored before the run
      // WHEN: steps build a page of the quote, and a page and an archive of the catalogue, then attach each
      // THEN: the page of the quote attaches, and every file built from the catalogue is refused
      await expectDerivedFileNeedsRunInputs({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  /** `-020` — see its test. */
  const expectOwnUrlCarriesFileStanding = async ({
    startServerWithSchema,
    request,
    executeQuery,
    createAuthenticatedAdmin,
  }: ProvenanceFixtures): Promise<void> => {
    // GIVEN: the inbox, four messages with no file, the confidential
    // contract in `message-attachments`, and a brochure in the public
    // `brochures` bucket, both stored by an admin before any run
    await bootProvenanceInbox({ startServerWithSchema, executeQuery, createAuthenticatedAdmin }, [
      'Maison Lefort',
      'Atelier Duval',
      'Menuiserie Caron',
      'Carrelages Weiss',
    ])
    const contractKey = await uploadPdfThroughApi(
      request,
      'message-attachments',
      'contrat-cadre-2026.pdf',
      CONTRACT_PDF
    )
    const brochureKey = await uploadPdfThroughApi(
      request,
      'brochures',
      'catalogue-cuisines-2026.pdf',
      makeTestPdf(['Catalogue cuisines Atelier Marceau 2026'])
    )
    const origin = serverOrigin()
    const attachmentOf = async (sender: string): Promise<unknown> =>
      (await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [sender]))
        .attachment ?? null

    // WHEN: a call sends Maison Lefort's quote; the run stores it, signs a
    // download link to it, uploads from that link and attaches the upload
    const ownLink = await request.post('/api/automations/store-sign-fetch-then-attach/webhook', {
      data: { sender: 'Maison Lefort', fileData: QUOTE_PDF_DATA_URI, origin },
    })

    // THEN: the upload is on the message — the link served bytes this run
    // brought in
    expect(ownLink.status()).toBe(200)
    expect(await attachmentOf('Maison Lefort')).not.toBeNull()

    // WHEN: a run signs a download link to the contract, and a call hands
    // that link to a run that uploads from it and attaches the upload
    const minted = await request.post('/api/automations/sign-link/webhook', {
      data: { fileKey: contractKey },
    })
    const link = ((await minted.json()) as { readonly output: { readonly url: string } }).output.url
    await request.post('/api/automations/fetch-then-attach/webhook', {
      data: { sender: 'Atelier Duval', fileUrl: new URL(link, origin).href },
    })
    const signedRefusal = await failedStepError(request, 'fetch-then-attach')

    // AND: a call hands the same automation the brochure URL of the public bucket
    await request.post('/api/automations/fetch-then-attach/webhook', {
      data: {
        sender: 'Menuiserie Caron',
        fileUrl: `${origin}/api/buckets/brochures/files/${brochureKey}`,
      },
    })
    const publicRefusal = await failedStepError(request, 'fetch-then-attach')

    // THEN: neither message holds a file, and both runs failed with the
    // refusal a key nothing holds earns — each URL served a file the app held
    // before the run, so the upload carries that file's standing
    expect(await attachmentOf('Atelier Duval')).toBeNull()
    expect(await attachmentOf('Menuiserie Caron')).toBeNull()
    const missing = await missingKeyRefusal(request, 'Carrelages Weiss')
    expect(signedRefusal).toBe(missing)
    expect(publicRefusal).toBe(missing)
  }

  test(
    'APP-BUCKETS-ATTACHMENT-REF-020: an automation step writing as nobody attaches no upload from a URL of the app that serves a file stored before the run, a signed download link or a public bucket file, while an upload from a link to a file the run stored still attaches',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a contract stored before the run, and a file the run itself stores
      // WHEN: the run uploads from the app's own signed link and public file URL of each, then attaches the upload
      // THEN: uploads serving the earlier contract are refused, and the upload from the run's file attaches
      await expectOwnUrlCarriesFileStanding({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  /** `-021` — see its test. */
  const expectGivenUpKeyNotOwn = async ({
    startServerWithSchema,
    request,
    executeQuery,
    createAuthenticatedAdmin,
  }: ProvenanceFixtures): Promise<void> => {
    // GIVEN: the inbox, four messages with no file, and the confidential
    // contract an admin stored in `message-attachments` before any run
    await bootProvenanceInbox({ startServerWithSchema, executeQuery, createAuthenticatedAdmin }, [
      'Maison Lefort',
      'Atelier Duval',
      'Menuiserie Caron',
      'Carrelages Weiss',
    ])
    const contractKey = await uploadPdfThroughApi(
      request,
      'message-attachments',
      'contrat-cadre-2026.pdf',
      CONTRACT_PDF
    )
    const colleagueHook = `${serverOrigin()}/api/automations/file-contract-at/webhook`
    const attachmentOf = async (sender: string): Promise<unknown> =>
      (await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [sender]))
        .attachment ?? null

    // WHEN: a call sends Maison Lefort's quote; the run stores it at
    // `courrier/lefort.pdf`, moves it to `courrier/lefort-classe.pdf` and
    // attaches the moved file
    const moved = await request.post('/api/automations/store-move-attach-destination/webhook', {
      data: { sender: 'Maison Lefort', ref: 'lefort', fileData: QUOTE_PDF_DATA_URI },
    })

    // THEN: the moved file is on the message — a move carries its standing
    expect(moved.status()).toBe(200)
    expect(await attachmentOf('Maison Lefort')).toBe('courrier/lefort-classe.pdf')

    // WHEN: a run stores a quote at `courrier/duval.pdf` and deletes it; a
    // colleague's automation then files the contract at that same key while
    // the run goes on, and the run attaches the key
    await request.post('/api/automations/store-delete-attach/webhook', {
      data: {
        sender: 'Atelier Duval',
        ref: 'duval',
        fileData: QUOTE_PDF_DATA_URI,
        fileKey: contractKey,
        colleagueHook,
      },
    })
    const deletedRefusal = await failedStepError(request, 'store-delete-attach')

    // AND: a run stores a quote at `courrier/caron.pdf` and moves it away;
    // the colleague files the contract at the key it left, and the run
    // attaches that key
    await request.post('/api/automations/store-move-attach/webhook', {
      data: {
        sender: 'Menuiserie Caron',
        ref: 'caron',
        fileData: QUOTE_PDF_DATA_URI,
        fileKey: contractKey,
        colleagueHook,
      },
    })
    const movedAwayRefusal = await failedStepError(request, 'store-move-attach')

    // THEN: the colleague did file the contract at both keys, in a run of its own
    const colleagueRuns = (await (
      await request.get('/api/automations/runs?automationName=file-contract-at')
    ).json()) as { readonly runs: readonly { readonly status: string }[] }
    expect(colleagueRuns.runs.map((run) => run.status)).toEqual(['completed', 'completed'])

    // AND: neither message holds the contract, and both runs failed with
    // the refusal a key nothing holds earns — the run gave those keys up
    expect(await attachmentOf('Atelier Duval')).toBeNull()
    expect(await attachmentOf('Menuiserie Caron')).toBeNull()
    const missing = await missingKeyRefusal(request, 'Carrelages Weiss')
    expect(deletedRefusal).toBe(missing)
    expect(movedAwayRefusal).toBe(missing)
  }

  test(
    'APP-BUCKETS-ATTACHMENT-REF-021: a key an automation run deleted or moved away no longer counts as its own, so a file another writer stores there during the run is not attached by a step writing as nobody, while the moved file still attaches',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: files a run stores, then deletes or moves away
      // WHEN: another writer stores a contract at the deleted key while the run goes on, and the run attaches both keys
      // THEN: the contract at the given-up key is refused, and the moved file attaches at its new key
      await expectGivenUpKeyNotOwn({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  /** `-022` — see its test. */
  const expectPauseKeepsLedger = async ({
    startServerWithSchema,
    request,
    executeQuery,
    createAuthenticatedAdmin,
  }: ProvenanceFixtures): Promise<void> => {
    // GIVEN: the inbox, three messages with no file, and the confidential
    // contract an admin stored in `message-attachments` before any run
    await bootProvenanceInbox({ startServerWithSchema, executeQuery, createAuthenticatedAdmin }, [
      'Maison Lefort',
      'Atelier Duval',
      'Carrelages Weiss',
    ])
    const contractKey = await uploadPdfThroughApi(
      request,
      'message-attachments',
      'contrat-cadre-2026.pdf',
      CONTRACT_PDF
    )
    const attachmentOf = async (sender: string): Promise<unknown> =>
      (await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [sender]))
        .attachment ?? null
    const approveNewestRun = async (automation: string, ref: string): Promise<void> => {
      const runId = await latestRunIdOf(request, automation)
      const pending = await executeQuery(
        `SELECT id FROM system.automation_approval_requests
         WHERE message LIKE $1 AND status = 'pending'`,
        [`%${ref}%`]
      )
      expect(pending.rows).toHaveLength(1)
      const approved = await request.post(
        `/api/automations/runs/${runId}/approvals/${String(pending.rows[0].id)}/approve`
      )
      expect(approved.status()).toBe(200)
    }

    // WHEN: a call sends Maison Lefort's quote; the run stores it at
    // `courrier/lefort-signe.pdf`, then pauses on an approval
    await request.post('/api/automations/store-approve-attach/webhook', {
      data: { sender: 'Maison Lefort', ref: 'lefort', fileData: QUOTE_PDF_DATA_URI },
    })

    // THEN: nothing is attached while the run waits
    expect(await attachmentOf('Maison Lefort')).toBeNull()

    // WHEN: the admin approves, and the run resumes and attaches the key
    await approveNewestRun('store-approve-attach', 'lefort')

    // THEN: the quote is on the message — the run stored it before it
    // paused, and the pause did not forget that
    await expect.poll(async () => attachmentOf('Maison Lefort')).toBe('courrier/lefort-signe.pdf')

    // WHEN: a call hands a run the contract key to copy before its approval,
    // and the admin approves that run too
    await request.post('/api/automations/copy-approve-attach/webhook', {
      data: { sender: 'Atelier Duval', ref: 'duval', fileKey: contractKey },
    })
    await approveNewestRun('copy-approve-attach', 'duval')

    // THEN: the resumed run failed at its attaching step with the refusal a
    // key nothing holds earns, and the message holds no file — the copy held
    // bytes that existed before the run, and still does after the pause
    await expect
      .poll(async () => {
        const runId = await latestRunIdOf(request, 'copy-approve-attach')
        const run = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
          readonly status: string
        }
        return run.status
      })
      .toBe('failed')
    const copyRefusal = await failedStepError(request, 'copy-approve-attach')
    expect(await attachmentOf('Atelier Duval')).toBeNull()
    expect(copyRefusal).toBe(await missingKeyRefusal(request, 'Carrelages Weiss'))
  }

  test(
    'APP-BUCKETS-ATTACHMENT-REF-022: a file an automation run stored before an approval still attaches as its own once the approval resumes the run, while a copy of a file that existed before the run stays refused after the resume',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a run that stores a file and copies one stored before it, then waits for an approval
      // WHEN: the approval resumes the run, and it attaches both
      // THEN: the file it stored attaches, and the copy stays refused
      await expectPauseKeepsLedger({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  /** `-029` — the canonical address the app is configured with, which is NOT the one the test reaches it on. */
  const CANONICAL_BASE_URL = 'https://courrier.atelier-marceau.example'

  /** `-029` — see its test. */
  const expectFileUrlOnUnnamedHostCarriesStanding = async ({
    startServerWithSchema,
    request,
    executeQuery,
    createAuthenticatedAdmin,
    mockServer,
  }: ProvenanceFixtures & Pick<ServerFixtures, 'mockServer'>): Promise<void> => {
    // GIVEN: the inbox, configured with a canonical address (`BASE_URL`) the
    // server is NOT reached on here, four messages with no file, and a
    // brochure an admin stored in the public `brochures` bucket before any run
    await startServerWithSchema(provenanceInboxApp, {
      env: { BASE_URL: CANONICAL_BASE_URL, SOVRIUM_ALLOW_INSECURE: '1' },
    })
    await createAuthenticatedAdmin(INBOX_ADMIN)
    await Promise.all(
      ['Maison Lefort', 'Atelier Duval', 'Menuiserie Caron', 'Carrelages Weiss'].map((sender) =>
        executeQuery('INSERT INTO messages (sender, body) VALUES ($1, $2)', [
          sender,
          `Message de ${sender}`,
        ])
      )
    )
    const brochureKey = await uploadPdfThroughApi(
      request,
      'brochures',
      'catalogue-cuisines-2026.pdf',
      makeTestPdf(['Catalogue cuisines Atelier Marceau 2026'])
    )
    // The address the server answers on, which `BASE_URL` does not name.
    const unnamedOrigin = serverOrigin()
    expect(unnamedOrigin).not.toBe(CANONICAL_BASE_URL)
    const attachmentOf = async (sender: string): Promise<unknown> =>
      (await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [sender]))
        .attachment ?? null

    // WHEN: a call sends Maison Lefort's quote; the run publishes it at
    // `relais/lefort.pdf` in `brochures`, uploads it back from its file URL on
    // the unnamed address, and attaches the upload
    const ownFile = await request.post('/api/automations/publish-fetch-then-attach/webhook', {
      data: {
        sender: 'Maison Lefort',
        ref: 'lefort',
        fileData: QUOTE_PDF_DATA_URI,
        fileUrl: `${unnamedOrigin}/api/buckets/brochures/files/relais/lefort.pdf`,
      },
    })

    // THEN: the upload is on the message — the URL served a file this run
    // stored, so its bytes are the run's own
    expect(ownFile.status()).toBe(200)
    expect(await attachmentOf('Maison Lefort')).not.toBeNull()

    // WHEN: a call hands a run a file URL of another host, a supplier's
    // catalogue, and the run uploads from it and attaches it
    await mockServer.seedFile(
      'catalogue-fournisseur.pdf',
      makeTestPdf(['Catalogue Carrelages Weiss 2026']),
      'application/pdf'
    )
    const foreign = await request.post('/api/automations/fetch-then-attach/webhook', {
      data: {
        sender: 'Atelier Duval',
        fileUrl: mockServer.getFileUrl('catalogue-fournisseur.pdf'),
      },
    })

    // THEN: the catalogue is on the message — bytes from another host came in
    // with the run
    expect(foreign.status()).toBe(200)
    expect(await attachmentOf('Atelier Duval')).not.toBeNull()

    // WHEN: a call hands the same automation the brochure's file URL on the
    // unnamed address
    await request.post('/api/automations/fetch-then-attach/webhook', {
      data: {
        sender: 'Menuiserie Caron',
        fileUrl: `${unnamedOrigin}/api/buckets/brochures/files/${brochureKey}`,
      },
    })

    // THEN: the message holds no file, and the run failed with the refusal a
    // key nothing holds earns — the URL names a file the app held before the
    // run, whatever host it was reached on
    expect(await attachmentOf('Menuiserie Caron')).toBeNull()
    const unnamedHostRefusal = await failedStepError(request, 'fetch-then-attach')
    expect(unnamedHostRefusal).toBe(await missingKeyRefusal(request, 'Carrelages Weiss'))
  }

  test(
    'APP-BUCKETS-ATTACHMENT-REF-029: an automation step writing as nobody attaches no upload from a file URL of the app reached on an address its canonical address does not name, when that URL serves a file stored before the run, while an upload of a file the run stored, and one from another host, still attach',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: an app whose canonical address is not the one it is reached on, and a brochure stored before the run
      // WHEN: runs upload from the app's file URL on that unnamed address, and from another host, then attach each
      // THEN: the brochure is refused with the one refusal, and the run's own file and the other host's file attach
      await expectFileUrlOnUnnamedHostCarriesStanding({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
        mockServer,
      })
    }
  )

  /** `-030` — see its test. */
  const expectRedirectToStoredFileCarriesStanding = async ({
    startServerWithSchema,
    request,
    executeQuery,
    createAuthenticatedAdmin,
    mockServer,
  }: ProvenanceFixtures & Pick<ServerFixtures, 'mockServer'>): Promise<void> => {
    // GIVEN: the inbox, three messages with no file, and a brochure an admin
    // stored in the public `brochures` bucket before any run
    await bootProvenanceInbox({ startServerWithSchema, executeQuery, createAuthenticatedAdmin }, [
      'Maison Lefort',
      'Atelier Duval',
      'Carrelages Weiss',
    ])
    const brochureKey = await uploadPdfThroughApi(
      request,
      'brochures',
      'catalogue-cuisines-2026.pdf',
      makeTestPdf(['Catalogue cuisines Atelier Marceau 2026'])
    )
    const origin = serverOrigin()
    const attachmentOf = async (sender: string): Promise<unknown> =>
      (await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [sender]))
        .attachment ?? null
    // A supplier's link shortener: each link answers `302` to the address it hides.
    const shortLink = async (slug: string, target: string): Promise<string> => {
      await mockServer.seedResponse(slug, { moved: true }, 302, { headers: { Location: target } })
      return mockServer.getApiUrl(slug)
    }

    // WHEN: a call sends Maison Lefort's quote and a short link to the file
    // URL the run publishes it at; the run publishes it, uploads from the short
    // link and attaches the upload
    const ownRedirect = await request.post('/api/automations/publish-fetch-then-attach/webhook', {
      data: {
        sender: 'Maison Lefort',
        ref: 'lefort',
        fileData: QUOTE_PDF_DATA_URI,
        fileUrl: await shortLink(
          'devis-lefort',
          `${origin}/api/buckets/brochures/files/relais/lefort.pdf`
        ),
      },
    })

    // THEN: the upload is on the message — the redirect led to a file the run
    // stored
    expect(ownRedirect.status()).toBe(200)
    expect(await attachmentOf('Maison Lefort')).not.toBeNull()

    // WHEN: a call hands a run a short link to the brochure's file URL, and
    // the run uploads from it and attaches it
    await request.post('/api/automations/fetch-then-attach/webhook', {
      data: {
        sender: 'Atelier Duval',
        fileUrl: await shortLink(
          'catalogue-marceau',
          `${origin}/api/buckets/brochures/files/${brochureKey}`
        ),
      },
    })

    // THEN: the message holds no file, and the run failed with the refusal a
    // key nothing holds earns — the link was another host's, but the bytes
    // came from a file the app held before the run
    expect(await attachmentOf('Atelier Duval')).toBeNull()
    const redirectRefusal = await failedStepError(request, 'fetch-then-attach')
    expect(redirectRefusal).toBe(await missingKeyRefusal(request, 'Carrelages Weiss'))
  }

  test(
    'APP-BUCKETS-ATTACHMENT-REF-030: an automation step writing as nobody attaches no upload from a link of another host that redirects to a file URL of the app serving a file stored before the run, while a link redirecting to a file the run stored still attaches',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: a brochure stored before the run, and a link on another host that redirects to its file URL
      // WHEN: a run uploads from that link, and another from a link redirecting to a file it stored, then each attaches
      // THEN: the redirected brochure is refused with the one refusal, and the run's own file attaches
      await expectRedirectToStoredFileCarriesStanding({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
        mockServer,
      })
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // -023 to -025 — `output.attachTo` in a run nobody started
  // ─────────────────────────────────────────────────────────────────────────
  //
  // A `document/*` or `pdf/*` step that attaches its output in a run nobody
  // started admits each file it read only when that file came in with the run,
  // or is an attachment of the very record it writes, read out of a field at
  // least as many people may read as the field it writes.

  /** `-023` to `-025` — the signed contract a client file is built from. */
  const SIGNED_CONTRACT_PDF = makeTestPdf([
    'Contrat signe Maison Lefort 2026 - confidentiel',
    'Annexe - confidentiel',
  ])

  /** `-025` — the cover page a call sends with the build request. */
  const COVER_PDF_DATA_URI = pdfDataUri(['Dossier client Maison Lefort'])

  /** `-025` to `-027` — the general terms every client file closes on. */
  const TERMS_PDF = makeTestPdf(['Conditions generales Atelier Marceau 2026'])

  /**
   * `-023` to `-028` — the agency's client records: the signed contract and the
   * client file only an admin reads, a summary every member reads; the
   * agency's library of shared documents; and the client references it
   * publishes, whose case study only signed-in staff read while their public
   * sheet is read by anyone, in a bucket anyone downloads from. Every
   * automation is a webhook nobody signs in to.
   */
  const clientFilesApp = {
    name: 'atelier-marceau-clients',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'client-files',
        permissions: { upload: ['admin'], download: ['admin'], delete: ['admin'] },
      },
      {
        name: 'library',
        permissions: { upload: ['admin'], download: ['admin', 'member'], delete: ['admin'] },
      },
      {
        name: 'showcase',
        permissions: { upload: ['admin'], download: 'all', delete: ['admin'] },
      },
    ],
    tables: [
      {
        id: 1,
        name: 'clients',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text', required: true },
          { id: 2, name: 'signed_contract', type: 'single-attachment', bucket: 'client-files' },
          { id: 3, name: 'client_file', type: 'single-attachment', bucket: 'client-files' },
          { id: 4, name: 'summary', type: 'single-attachment', bucket: 'client-files' },
        ],
        permissions: {
          read: ['admin', 'member'],
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
          fields: [
            { field: 'signed_contract', read: ['admin'] },
            { field: 'client_file', read: ['admin'] },
          ],
        },
      },
      {
        id: 2,
        name: 'client_references',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text', required: true },
          { id: 2, name: 'case_study', type: 'single-attachment', bucket: 'client-files' },
          { id: 3, name: 'public_sheet', type: 'single-attachment', bucket: 'showcase' },
        ],
        permissions: {
          read: 'all',
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
          fields: [{ field: 'case_study', read: 'authenticated' }],
        },
      },
    ],
    automations: [
      nobodyWebhook('cut-into-client-file', [cutFirstPage('client_file')]),
      nobodyWebhook('cut-into-summary', [cutFirstPage('summary')]),
      nobodyWebhook('cut-into-public-sheet', [
        cutFirstPage('public_sheet', { table: 'client_references', source: 'case_study' }),
      ]),
      // The client file of the PDF actions guide: a cover, then the signed contract.
      nobodyWebhook('build-client-file', buildClientFileSteps([])),
      // The same client file closing on the terms the agency keeps in its library bucket.
      nobodyWebhook(
        'build-client-file-with-library-terms',
        buildClientFileSteps([{ key: '{{trigger.data.terms}}', bucket: 'library' }])
      ),
    ],
  } as Parameters<ServerFixtures['startServerWithSchema']>[0]

  /** The two clients `bootClientFiles` files, by id. */
  interface ClientFiles {
    readonly lefort: string
    readonly duval: string
  }

  /**
   * Boot the client records, sign the admin in, and file two clients, each with
   * a signed contract the admin stored before any run. Answers their ids.
   */
  const bootClientFiles = async ({
    startServerWithSchema,
    request,
    executeQuery,
    createAuthenticatedAdmin,
  }: ProvenanceFixtures): Promise<ClientFiles> => {
    await startServerWithSchema(clientFilesApp)
    await createAuthenticatedAdmin(INBOX_ADMIN)
    const file = async (name: string): Promise<string> => {
      const contract = await uploadPdfThroughApi(
        request,
        'client-files',
        `contrat-${name}.pdf`,
        SIGNED_CONTRACT_PDF
      )
      const row = await executeQuery(
        'INSERT INTO clients (name, signed_contract) VALUES ($1, $2) RETURNING id',
        [name, contract]
      )
      return String(row.id)
    }
    return { lefort: await file('Maison Lefort'), duval: await file('Atelier Duval') }
  }

  /** The file `field` of client `id` holds, or `null`. */
  const clientFieldOf = async (
    executeQuery: ServerFixtures['executeQuery'],
    id: string,
    field: 'client_file' | 'summary'
  ): Promise<unknown> =>
    (await executeQuery(`SELECT ${field} FROM clients WHERE id = $1`, [id]))[field] ?? null

  /** `-023` — see its test. `booted`: the clients a caller already filed on this server. */
  const expectCutPageNotAttachedElsewhere = async (
    fixtures: ProvenanceFixtures,
    booted?: ClientFiles
  ): Promise<void> => {
    const { request, executeQuery } = fixtures
    // GIVEN: two clients, each with a signed contract stored before any run
    const { lefort, duval } = booted ?? (await bootClientFiles(fixtures))

    // WHEN: a call has a run cut the first page of Maison Lefort's contract
    // and attach it to Atelier Duval's client file
    await request.post('/api/automations/cut-into-client-file/webhook', {
      data: { from: lefort, to: duval },
    })

    // THEN: the run failed at its step with the attachment refusal, naming the
    // contract it read, and Atelier Duval's client file is still empty
    const refusal = await failedStepError(request, 'cut-into-client-file', 'cutPage')
    expect(refusal).toContain(ATTACHMENT_REFUSAL)
    expect(refusal).toContain(`clients.signed_contract of record ${lefort}`)
    expect(refusal).toContain(`nor an attachment of record ${duval} of clients`)
    expect(await clientFieldOf(executeQuery, duval, 'client_file')).toBeNull()
  }

  test(
    'APP-BUCKETS-ATTACHMENT-REF-023: a document or PDF step in a run nobody started attaches no file it built from a stored file of another record',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: two clients, each with a signed contract stored before any run
      // WHEN: a run nobody started cuts a page of one client's contract into the other client's file
      // THEN: the step fails with the attachment refusal, and nothing is attached
      await expectCutPageNotAttachedElsewhere({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  /** `-024` — see its test. `booted`: the clients a caller already filed on this server. */
  const expectSameRecordWiderFieldRefused = async (
    fixtures: ProvenanceFixtures,
    booted?: ClientFiles
  ): Promise<void> => {
    const { request, executeQuery } = fixtures
    // GIVEN: Maison Lefort's signed contract, which only an admin reads
    const { lefort } = booted ?? (await bootClientFiles(fixtures))

    // WHEN: a call has a run cut its first page into the same client's
    // summary, which every member reads
    await request.post('/api/automations/cut-into-summary/webhook', {
      data: { from: lefort, to: lefort },
    })

    // THEN: the run failed with the attachment refusal, naming the field the
    // page would reach more people through, and the summary is still empty
    const refusal = await failedStepError(request, 'cut-into-summary', 'cutPage')
    expect(refusal).toContain(ATTACHMENT_REFUSAL)
    expect(refusal).toContain('is read by fewer people than clients.summary')
    expect(await clientFieldOf(executeQuery, lefort, 'summary')).toBeNull()
  }

  test(
    'APP-BUCKETS-ATTACHMENT-REF-024: a document or PDF step in a run nobody started attaches no file built from an attachment of the same record into a field more people may read',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client's signed contract that only an admin reads
      // WHEN: a run nobody started cuts its first page into the same client's summary, which every member reads
      // THEN: the step fails with the attachment refusal, and the summary stays empty
      await expectSameRecordWiderFieldRefused({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  /** `-025` — see its test. `booted`: the clients a caller already filed on this server. */
  const expectSameRecordClientFileAttached = async (
    fixtures: ProvenanceFixtures,
    booted?: ClientFiles
  ): Promise<void> => {
    const { request, executeQuery } = fixtures
    // GIVEN: Maison Lefort's signed contract, which only an admin reads
    const { lefort } = booted ?? (await bootClientFiles(fixtures))

    // WHEN: a call sends a cover page; the run stores it, merges it with the
    // first page of the signed contract and attaches the merge to the same
    // client's file, which only an admin reads too
    const built = await request.post('/api/automations/build-client-file/webhook', {
      data: { id: lefort, cover: COVER_PDF_DATA_URI },
    })

    // THEN: the run completed and the client file holds the merged PDF
    expect(built.status()).toBe(200)
    const runId = await latestRunIdOf(request, 'build-client-file')
    const run = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
      readonly status: string
    }
    expect(run.status).toBe('completed')
    const key = await clientFieldOf(executeQuery, lefort, 'client_file')
    expect(key).not.toBeNull()
    const merged = await request.get(`/api/buckets/client-files/files/${String(key)}`)
    expect(merged.status()).toBe(200)
  }

  /**
   * `-025`, `-027` — the client records shipped as a project, with the general
   * terms declared as a private asset beside the config. `build-client-file-
   * with-terms` is the PDF actions guide's example, naming the asset in its
   * configuration; `build-client-file-from-list` merges whatever input list the
   * call sends.
   */
  const clientFilesProjectConfig = {
    ...clientFilesApp,
    assets: [{ path: 'legal/terms-2026.pdf' }],
    automations: [
      nobodyWebhook(
        'build-client-file-with-terms',
        buildClientFileSteps([{ asset: 'legal/terms-2026.pdf' }])
      ),
      nobodyWebhook('build-client-file-from-list', buildClientFileSteps('{{trigger.data.inputs}}')),
    ],
  }

  /** A webhook call on a project server, and what its run answered. */
  interface ProjectRun {
    readonly status: number
    readonly runStatus: string
    readonly stepOutput: (step: string) => Readonly<Record<string, unknown>> | undefined
    readonly stepError: (step: string) => string
  }

  /** Call `automation`'s webhook on the project at `url`, and read its run as the signed-in admin. */
  const runOnClientProject = async (
    url: string,
    cookie: string,
    automation: string,
    data: Readonly<Record<string, unknown>>
  ): Promise<ProjectRun> => {
    const response = await fetch(`${url}/api/automations/${automation}/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
    const body = (await response.json()) as { readonly id?: string }
    const run = (await (
      await fetch(`${url}/api/automations/runs/${String(body.id)}`, { headers: { cookie } })
    ).json()) as {
      readonly status: string
      readonly steps: readonly {
        readonly name: string
        readonly output?: Readonly<Record<string, unknown>> | null
        readonly error?: string | null
      }[]
    }
    const stepOf = (step: string) => run.steps.find((candidate) => candidate.name === step)
    return {
      status: response.status,
      runStatus: run.status,
      stepOutput: (step) => stepOf(step)?.output ?? undefined,
      stepError: (step) => String(stepOf(step)?.error),
    }
  }

  /**
   * Boot the client records project, sign its admin in, and file Maison Lefort
   * with a signed contract the admin stored before any run. Answers the server,
   * the admin's cookie and the client's id; the caller stops the server.
   */
  const bootClientFilesProject = async (
    storage: ServerFixtures['storage']
  ): Promise<{
    readonly url: string
    readonly cookie: string
    readonly lefort: string
    readonly stop: () => Promise<void>
  }> => {
    const project = await writeAssetProject(clientFilesProjectConfig, {
      'legal/terms-2026.pdf': TERMS_PDF,
    })
    const server = await startAssetProject(project, { ...storage.getEnv(), ...PROJECT_ADMIN_ENV })
    const stop = async (): Promise<void> => {
      await server.cleanup()
      await project.cleanup()
    }
    try {
      const { cookie } = await signInToProject(server.url)
      const contract = await uploadToProjectBucket(
        server.url,
        { cookie },
        {
          bucket: 'client-files',
          name: 'contrat-maison-lefort.pdf',
          bytes: SIGNED_CONTRACT_PDF,
          mimeType: 'application/pdf',
        }
      )
      const created = await fetch(`${server.url}/api/tables/clients/records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie, Origin: server.url },
        body: JSON.stringify({ name: 'Maison Lefort', signed_contract: contract }),
      })
      expect(created.status).toBe(201)
      const lefort = String(((await created.json()) as { readonly id: unknown }).id)
      return { url: server.url, cookie, lefort, stop }
    } catch (error) {
      await stop()
      throw error
    }
  }

  /** A booted client records project, as `bootClientFilesProject` answers it. */
  type ClientFilesProject = Awaited<ReturnType<typeof bootClientFilesProject>>

  /**
   * Run `body` on `shared`, a project a caller booted and stops; without one,
   * on a project booted for `body` alone and stopped after it.
   */
  const onClientFilesProject = async (
    storage: ServerFixtures['storage'],
    shared: ClientFilesProject | undefined,
    body: (project: ClientFilesProject) => Promise<void>
  ): Promise<void> => {
    if (shared !== undefined) return body(shared)
    const own = await bootClientFilesProject(storage)
    try {
      await body(own)
    } finally {
      await own.stop()
    }
  }

  /** `-025` — the asset half: see its test. `shared`: a project a caller booted. */
  const expectClientFileWithAssetTermsAttached = async (
    storage: ServerFixtures['storage'],
    shared?: ClientFilesProject
  ): Promise<void> =>
    // GIVEN: the client records shipped with the general terms as an asset,
    // and Maison Lefort's signed contract, which only an admin reads
    onClientFilesProject(storage, shared, async ({ url, cookie, lefort }) => {
      // WHEN: a call sends a cover page; the run stores it, merges it with the
      // first page of the signed contract and the terms the configuration
      // names, and attaches the merge to the same client's file
      const built = await runOnClientProject(url, cookie, 'build-client-file-with-terms', {
        id: lefort,
        cover: COVER_PDF_DATA_URI,
      })

      // THEN: the run completed, its merge holds the cover, the contract page
      // and the terms, and Maison Lefort's client file names it
      expect(built.status).toBe(200)
      expect(built.runStatus).toBe('completed')
      const merge = built.stepOutput('buildClientFile')
      expect(merge?.['pages']).toBe(3)
      const key = String(merge?.['key'])
      expect(await projectClientText(url, cookie, lefort)).toContain(key)
    })

  test(
    'APP-BUCKETS-ATTACHMENT-REF-025: a document or PDF step in a run nobody started attaches a file built from files its run brought in, an asset its configuration names, and an attachment of the same record read by no more people than the field it writes',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin, storage }) => {
      // GIVEN: a client's signed contract that only an admin reads, and the general terms declared as an asset
      // WHEN: a run nobody started merges a cover it stored, the first contract page and the terms into the same client's file
      // THEN: the merge is attached to the client file
      await expectSameRecordClientFileAttached({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
      })
      await expectClientFileWithAssetTermsAttached(storage)
    }
  )

  /** `-026` — see its test. `booted`: the clients a caller already filed on this server. */
  const expectLibraryTermsRefused = async (
    fixtures: ProvenanceFixtures,
    booted?: ClientFiles
  ): Promise<void> => {
    const { request, executeQuery } = fixtures
    // GIVEN: Maison Lefort's signed contract, and the general terms the admin
    // stored in the library bucket before any run
    const { lefort } = booted ?? (await bootClientFiles(fixtures))
    const terms = await uploadPdfThroughApi(request, 'library', 'terms-2026.pdf', TERMS_PDF)
    const prior = await clientFieldOf(executeQuery, lefort, 'client_file')

    // WHEN: a call has a run build Maison Lefort's client file closing on the
    // library's terms
    await request.post('/api/automations/build-client-file-with-library-terms/webhook', {
      data: { id: lefort, cover: COVER_PDF_DATA_URI, terms },
    })

    // THEN: the run failed at the merge with the attachment refusal, naming the
    // terms it read, and the client file is still empty
    const refusal = await failedStepError(
      request,
      'build-client-file-with-library-terms',
      'buildClientFile'
    )
    expect(refusal).toContain(ATTACHMENT_REFUSAL)
    expect(refusal).toContain(`file "${terms}" is neither a file this run brought in`)
    expect(await clientFieldOf(executeQuery, lefort, 'client_file')).toEqual(prior)
  }

  test(
    'APP-BUCKETS-ATTACHMENT-REF-026: a document or PDF step in a run nobody started attaches no file built from a file a business user stored in a bucket before the run',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client's signed contract, and terms the admin stored in the library bucket before any run
      // WHEN: a run nobody started merges a cover, the contract page and the library terms into the client file
      // THEN: the step fails with the attachment refusal naming the terms, and the client file stays empty
      await expectLibraryTermsRefused({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  /** `-027` — see its test. `shared`: a project a caller booted. */
  const expectCallChosenAssetRefused = async (
    storage: ServerFixtures['storage'],
    shared?: ClientFilesProject
  ): Promise<void> =>
    // GIVEN: the client records shipped with the general terms as an asset,
    // and Maison Lefort's signed contract, which only an admin reads
    onClientFilesProject(storage, shared, async ({ url, cookie, lefort }) => {
      const prior = await projectClientFileKey(url, cookie, lefort)
      // WHEN: a call sends the whole input list itself — the cover the run
      // stores, then the terms asset — so no asset path is written in the
      // configuration
      const fromList = await runOnClientProject(url, cookie, 'build-client-file-from-list', {
        id: lefort,
        cover: COVER_PDF_DATA_URI,
        inputs: [{ step: 'storeCover' }, { asset: 'legal/terms-2026.pdf' }],
      })

      // THEN: the run failed at the merge, naming the asset the call chose as
      // its second input, and the client file is still empty
      expect(fromList.runStatus).toBe('failed')
      const refusal = fromList.stepError('buildClientFile')
      expect(refusal).toContain('input #2')
      expect(refusal).toContain('{ asset }')
      expect(await projectClientFileKey(url, cookie, lefort)).toBe(prior)

      // WHEN (control): the same call sends a list naming only the cover the
      // run stores — the road itself attaches; only the asset was refused
      const coverOnly = await runOnClientProject(url, cookie, 'build-client-file-from-list', {
        id: lefort,
        cover: COVER_PDF_DATA_URI,
        inputs: [{ step: 'storeCover' }],
      })

      // THEN: that run completed and the client file names its merge
      expect(coverOnly.runStatus).toBe('completed')
      expect(await projectClientText(url, cookie, lefort)).toContain(
        String(coverOnly.stepOutput('buildClientFile')?.['key'])
      )
    })

  test(
    'APP-BUCKETS-ATTACHMENT-REF-027: a document or PDF step in a run nobody started attaches no file built from an asset whose path the configuration does not write out',
    { tag: ['@spec', '@domain:storage'] },
    async ({ storage }) => {
      // GIVEN: the general terms declared as an asset, and a merge whose whole input list the call sends
      // WHEN: a call sends a list naming the cover and the terms asset, then one naming the cover alone
      // THEN: the asset is refused and nothing attaches, while the cover-only merge attaches
      await expectCallChosenAssetRefused(storage)
    }
  )

  /** `-028` — see its test. `booted`: set when a caller already booted the client records. */
  const expectPublicSheetRefused = async (
    fixtures: ProvenanceFixtures,
    booted?: ClientFiles
  ): Promise<void> => {
    const { request, executeQuery } = fixtures
    // GIVEN: a client reference whose case study only signed-in staff read,
    // stored before any run, on a table anyone may read
    if (booted === undefined) await bootClientFiles(fixtures)
    const caseStudy = await uploadPdfThroughApi(
      request,
      'client-files',
      'etude-de-cas-maison-lefort.pdf',
      SIGNED_CONTRACT_PDF
    )
    const row = await executeQuery(
      'INSERT INTO client_references (name, case_study) VALUES ($1, $2) RETURNING id',
      ['Maison Lefort', caseStudy]
    )
    const reference = String(row.id)

    // WHEN: a call has a run cut the first page of the case study into the
    // same reference's public sheet, which a signed-out visitor reads
    await request.post('/api/automations/cut-into-public-sheet/webhook', {
      data: { from: reference, to: reference },
    })

    // THEN: the run failed with the attachment refusal, naming the field the
    // page would reach more people through, and the public sheet is still empty
    const refusal = await failedStepError(request, 'cut-into-public-sheet', 'cutPage')
    expect(refusal).toContain(ATTACHMENT_REFUSAL)
    expect(refusal).toContain('is read by fewer people than client_references.public_sheet')
    const sheet = await executeQuery('SELECT public_sheet FROM client_references WHERE id = $1', [
      reference,
    ])
    expect(sheet.public_sheet ?? null).toBeNull()
  }

  test(
    'APP-BUCKETS-ATTACHMENT-REF-028: a document or PDF step in a run nobody started attaches no file built from an attachment only signed-in people read into a field of the same record a signed-out visitor reads',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client reference whose case study only signed-in people read, on a table anyone may read
      // WHEN: a run nobody started cuts the case study's first page into the same reference's public sheet
      // THEN: the step fails with the attachment refusal, and the public sheet stays empty
      await expectPublicSheetRefused({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-REGRESSION: record writes and form submissions accept only files the writer can reach in the column bucket',
    { tag: ['@regression', '@domain:storage'] },
    async ({
      startServerWithSchema,
      playwright,
      mockServer,
      request,
      executeQuery,
      storage,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      signUp,
      signIn,
      signOut,
      adminSetRole,
      mcpClient,
      ai,
    }) => {
      const countByObjet = async (objet: string): Promise<number> => {
        const rows = await executeQuery(
          'SELECT COUNT(*) AS n FROM demandes_remboursement WHERE objet = $1',
          [objet]
        )
        return Number((rows.rows as ReadonlyArray<{ readonly n: unknown }>)[0]?.n)
      }

      let payslipKey = ''
      let quoteKey = ''
      const payroll = { email: 'paie-regression@cabinet-moreau.example', password: 'AdminPass123!' }

      await test.step('Setup: payroll files a payslip and a quote, then a desk member signs in', async () => {
        await startServerWithSchema(reimbursementRollupApp)
        await createAuthenticatedAdmin(payroll)
        payslipKey = await uploadThroughApi(
          request,
          'paie',
          'bulletin-2026-08-dupont.pdf',
          PAYSLIP_MARKER
        )
        quoteKey = await uploadThroughApi(
          request,
          'devis',
          'devis-audit-transports-girard.pdf',
          'DEVIS-AUDIT-TRANSPORTS-GIRARD-14800-EUR'
        )
        await signOut()
        await createAuthenticatedMember({
          email: 'camille.martin-regression@cabinet-moreau.example',
        })
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-001: Refuse a file the writer role cannot download', async () => {
        const direct = await request.get(`/api/buckets/paie/files/${payslipKey}`)
        expect(direct.status()).not.toBe(200)
        const allowed = await request.post('/api/tables/demandes_remboursement/records', {
          data: { objet: 'Taxi gare de Lyon — rendez-vous client', montant: 38.5 },
        })
        expect(allowed.status()).toBe(201)

        const attack = await request.post('/api/tables/demandes_remboursement/records', {
          data: { objet: 'Prime transport août 2026', montant: 75.2, bulletin_paie: payslipKey },
        })
        expect(attack.status()).toBe(400)
        const attackBody = await attack.text()
        expect(JSON.parse(attackBody).message).toBe(ATTACHMENT_REFUSAL)
        const missing = await request.post('/api/tables/demandes_remboursement/records', {
          data: {
            objet: 'Prime transport août 2026',
            montant: 75.2,
            bulletin_paie: NONEXISTENT_KEY,
          },
        })
        expect(missing.status()).toBe(400)
        expect(await missing.text()).toBe(attackBody)
        expect(await countByObjet('Prime transport août 2026')).toBe(0)
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-002: Refuse a file outside the column bucket on create and update', async () => {
        const archivedKey = await uploadThroughApi(
          request,
          'archives',
          'facture-brasserie-flo-2025-11.pdf',
          'BRASSERIE-FLO-2025-11-DEJEUNER-CLIENT-86-EUR'
        )
        const direct = await request.get(`/api/buckets/archives/files/${archivedKey}`)
        expect(direct.status()).toBe(200)
        const created = await request.post('/api/tables/demandes_remboursement/records', {
          data: { objet: 'Déjeuner client Groupe Lemaire', montant: 86 },
        })
        expect(created.status()).toBe(201)
        const recordId = (await created.json()).id as number

        const attack = await request.post('/api/tables/demandes_remboursement/records', {
          data: {
            objet: 'Déjeuner client Groupe Lemaire — relance',
            montant: 86,
            justificatif: archivedKey,
          },
        })
        expect(attack.status()).toBe(400)
        const attackBody = await attack.text()
        expect(JSON.parse(attackBody).message).toBe(ATTACHMENT_REFUSAL)
        const missing = await request.post('/api/tables/demandes_remboursement/records', {
          data: {
            objet: 'Déjeuner client Groupe Lemaire — relance',
            montant: 86,
            justificatif: NONEXISTENT_KEY,
          },
        })
        expect(missing.status()).toBe(400)
        expect(await missing.text()).toBe(attackBody)
        expect(await countByObjet('Déjeuner client Groupe Lemaire — relance')).toBe(0)

        const patched = await request.patch(
          `/api/tables/demandes_remboursement/records/${recordId}`,
          { data: { justificatif: archivedKey } }
        )
        expect(patched.status()).toBe(400)
        expect(JSON.parse(await patched.text()).message).toBe(ATTACHMENT_REFUSAL)
        const stored = await executeQuery(
          'SELECT justificatif FROM demandes_remboursement WHERE objet = $1',
          ['Déjeuner client Groupe Lemaire']
        )
        const row = (stored.rows as ReadonlyArray<{ readonly justificatif: unknown }>)[0]
        expect(JSON.stringify(row?.justificatif ?? null)).not.toContain(archivedKey)
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-003: Write the writer upload in the column bucket', async () => {
        const ticketKey = await uploadThroughApi(
          request,
          'justificatifs',
          'billet-tgv-paris-lyon-2026-09-22.pdf',
          'SNCF-TGV-INOUI-PARIS-LYON-2026-09-22-112-EUR'
        )
        const created = await request.post('/api/tables/demandes_remboursement/records', {
          data: {
            objet: 'Aller-retour Paris–Lyon, audit Transports Girard',
            montant: 112,
            justificatif: ticketKey,
          },
        })
        expect(created.status()).toBe(201)
        const stored = await executeQuery(
          'SELECT justificatif FROM demandes_remboursement WHERE objet = $1',
          ['Aller-retour Paris–Lyon, audit Transports Girard']
        )
        const row = (stored.rows as ReadonlyArray<{ readonly justificatif: unknown }>)[0]
        expect(JSON.stringify(row?.justificatif)).toContain(ticketKey)
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-004: Refuse a restricted file named by a JSON form submission', async () => {
        const ownKey = await uploadThroughApi(
          request,
          'justificatifs',
          'ticket-parking-orly-p4.pdf',
          'PARKING-ORLY-P4-2026-09-18-24-EUR'
        )
        const ownSubmission = await request.post('/api/forms/remboursement/submissions', {
          data: { objet: 'Parking Orly, séminaire Rennes', montant: 24, justificatif: ownKey },
        })
        expect(ownSubmission.status()).toBe(201)

        const attack = await request.post('/api/forms/remboursement/submissions', {
          data: { objet: 'Frais de repas septembre', montant: 64, justificatif: payslipKey },
        })
        expect(attack.status()).toBe(400)
        const attackBody = await attack.text()
        expect(attackBody).toContain(ATTACHMENT_REFUSAL)
        const missing = await request.post('/api/forms/remboursement/submissions', {
          data: { objet: 'Frais de repas septembre', montant: 64, justificatif: NONEXISTENT_KEY },
        })
        expect(missing.status()).toBe(400)
        expect(await missing.text()).toBe(attackBody)
        expect(await countByObjet('Frais de repas septembre')).toBe(0)
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-005: Refuse a stored file with no catalog entry', async () => {
        const orphanKey = '8c0e5d1a-2f4b-4c6d-9e8f-0a1b2c3d4e5f-facture-hotel-ibis-nantes.pdf'
        await storage.uploadFile(
          orphanKey,
          'HOTEL-IBIS-NANTES-2026-09-10-1-NUIT-94-EUR',
          'application/pdf'
        )
        const seeded = await storage.getFile(orphanKey)
        expect(seeded.content.toString()).toContain('HOTEL-IBIS-NANTES')

        const attack = await request.post('/api/tables/demandes_remboursement/records', {
          data: {
            objet: 'Hôtel Nantes, mission Coopérative Océane',
            montant: 94,
            justificatif: orphanKey,
          },
        })
        expect(attack.status()).toBe(400)
        const attackBody = await attack.text()
        expect(JSON.parse(attackBody).message).toBe(ATTACHMENT_REFUSAL)
        const missing = await request.post('/api/tables/demandes_remboursement/records', {
          data: {
            objet: 'Hôtel Nantes, mission Coopérative Océane',
            montant: 94,
            justificatif: NONEXISTENT_KEY,
          },
        })
        expect(missing.status()).toBe(400)
        expect(await missing.text()).toBe(attackBody)
        expect(await countByObjet('Hôtel Nantes, mission Coopérative Océane')).toBe(0)
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-006: A signed-in writer whose role is named guest references a file she may download', async () => {
        const consultant = await signUp({
          email: 'ines.haddad-regression@consultants.example',
          password: 'Consultante123!',
          name: 'Inès Haddad',
        })
        await signIn(payroll)
        await adminSetRole(consultant.user.id, 'guest')
        await signIn({
          email: 'ines.haddad-regression@consultants.example',
          password: 'Consultante123!',
        })
        expect((await request.get(`/api/buckets/devis/files/${quoteKey}`)).status()).toBe(200)
        const created = await request.post('/api/tables/demandes_remboursement/records', {
          data: { objet: 'Audit Transports Girard, devis', montant: 14_800, devis: quoteKey },
        })
        expect(created.status()).toBe(201)
        const attack = await request.post('/api/tables/demandes_remboursement/records', {
          data: { objet: 'Audit Transports Girard, paie', montant: 0, bulletin_paie: payslipKey },
        })
        expect(attack.status()).toBe(400)
        expect(JSON.parse(await attack.text()).message).toBe(ATTACHMENT_REFUSAL)
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-032: An update that sends back the key a field already holds is written, while naming another unreachable file stays refused', async () => {
        await signIn(payroll)
        const otherPayslip = await uploadThroughApi(
          request,
          'paie',
          'bulletin-2026-10-martin-regression.pdf',
          'BULLETIN-DE-PAIE-OCTOBRE-2026-MARTIN'
        )
        const filed = await request.post('/api/tables/demandes_remboursement/records', {
          data: { objet: 'Avance sur frais, octobre', montant: 300, bulletin_paie: payslipKey },
        })
        expect(filed.status()).toBe(201)
        const id = String(((await filed.json()) as { id: string | number }).id)
        await signOut()
        await createAuthenticatedMember({
          email: 'nicolas.petit-regression@cabinet-moreau.example',
        })
        const corrected = await request.patch(`/api/tables/demandes_remboursement/records/${id}`, {
          data: { montant: 320, bulletin_paie: payslipKey },
        })
        expect(corrected.status()).toBe(200)
        const row = await executeQuery(
          'SELECT montant, bulletin_paie FROM demandes_remboursement WHERE objet = $1',
          ['Avance sur frais, octobre']
        )
        const stored = row.rows[0] as { readonly montant: unknown; readonly bulletin_paie: unknown }
        expect(Number(stored.montant)).toBe(320)
        expect(JSON.stringify(stored.bulletin_paie)).toContain(payslipKey)
        const swapped = await request.patch(`/api/tables/demandes_remboursement/records/${id}`, {
          data: { bulletin_paie: otherPayslip },
        })
        expect(swapped.status()).toBe(400)
        expect(await swapped.text()).toContain(ATTACHMENT_REFUSAL)
      })

      await test.step("APP-BUCKETS-ATTACHMENT-REF-031: Saving through a form's edit link is checked as a first submission, while the file the submission holds is kept", async () => {
        await startServerWithSchema(editableReimbursementApp, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'paie-edit-regression@cabinet-moreau.example' })
        const editPayslip = await uploadThroughApi(
          request,
          'paie',
          'bulletin-2026-09-dupont-regression.pdf',
          PAYSLIP_MARKER
        )
        await signOut()
        await createAuthenticatedMember({ email: 'nicolas.petit-edit@cabinet-moreau.example' })
        const receiptKey = await uploadThroughApi(
          request,
          'justificatifs',
          'ticket-parking-orly-p4.pdf',
          'PARKING-ORLY-P4-2026-09-18-24-EUR'
        )
        const objet = 'Parking Orly, séminaire Rennes'
        const sent = await request.post('/api/forms/remboursement/submissions', {
          data: { objet, montant: 24, justificatif: receiptKey },
        })
        expect(sent.status()).toBe(201)
        const { editUrl } = (await sent.json()) as { readonly editUrl: string }
        const token = new URL(editUrl, 'http://x/').pathname.split('/').pop() ?? ''
        const edit = (fields: Readonly<Record<string, unknown>>) =>
          request.put(`/api/forms/remboursement/submissions/edit/${token}`, { data: fields })
        const refused = await edit({ objet, montant: 24, justificatif: editPayslip })
        expect(refused.status()).toBe(400)
        expect(await refused.text()).toContain(ATTACHMENT_REFUSAL)
        const stored = await executeQuery(
          'SELECT justificatif FROM demandes_remboursement WHERE objet = $1',
          [objet]
        )
        const held = JSON.stringify(
          (stored.rows[0] as { readonly justificatif: unknown }).justificatif
        )
        expect(held).toContain(receiptKey)
        expect(held).not.toContain(editPayslip)
        const kept = await edit({ objet, montant: 26, justificatif: receiptKey })
        expect(kept.ok()).toBe(true)
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-033: On a field the writer may write but not read, a held key and an unheld key are refused alike', async () => {
        await startServerWithSchema(
          {
            ...reimbursementApp,
            tables: reimbursementApp.tables.map((table) => ({
              ...table,
              permissions: {
                ...table.permissions,
                fields: [{ field: 'bulletin_paie', read: ['admin'], write: ['admin', 'member'] }],
              },
            })),
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'paie-hidden-regression@cabinet-moreau.example' })
        const heldKey = await uploadThroughApi(
          request,
          'paie',
          'bulletin-2026-11-dupont-regression.pdf',
          PAYSLIP_MARKER
        )
        const otherKey = await uploadThroughApi(
          request,
          'paie',
          'bulletin-2026-11-martin-regression.pdf',
          'BULLETIN-DE-PAIE-NOVEMBRE-2026-MARTIN'
        )
        const filed = await request.post('/api/tables/demandes_remboursement/records', {
          data: { objet: 'Avance sur frais, novembre', montant: 300, bulletin_paie: heldKey },
        })
        expect(filed.status()).toBe(201)
        const id = String(((await filed.json()) as { id: string | number }).id)
        await signOut()
        await createAuthenticatedMember({ email: 'nicolas.petit-hidden@cabinet-moreau.example' })
        const update = (key: string) =>
          request.patch(`/api/tables/demandes_remboursement/records/${id}`, {
            data: { montant: 320, bulletin_paie: key },
          })
        const held = await update(heldKey)
        const unheld = await update(otherKey)
        expect(held.status()).toBe(400)
        expect(await held.text()).toContain(ATTACHMENT_REFUSAL)
        expect(unheld.status()).toBe(held.status())
        expect(await unheld.text()).toBe(await held.text())
      })

      await test.step("APP-BUCKETS-ATTACHMENT-REF-034: A held key the bucket's download condition hides from the writer is written when sent back unchanged, while another hidden file stays refused", async () => {
        await startServerWithSchema(
          {
            ...reimbursementApp,
            buckets: reimbursementApp.buckets.map((bucket) =>
              bucket.name === 'justificatifs'
                ? {
                    ...bucket,
                    permissions: {
                      ...bucket.permissions,
                      fileRules: {
                        download: {
                          when: { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' },
                        },
                      },
                    },
                  }
                : bucket
            ),
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'compta-regression@cabinet-moreau.example' })
        const receiptKey = await uploadThroughApi(
          request,
          'justificatifs',
          'facture-hotel-lyon-2026-11.pdf',
          'FACTURE-HOTEL-LYON-NOVEMBRE-2026-184-EUR'
        )
        const otherReceipt = await uploadThroughApi(
          request,
          'justificatifs',
          'facture-train-paris-2026-11.pdf',
          'FACTURE-TRAIN-PARIS-NOVEMBRE-2026-96-EUR'
        )
        const filed = await request.post('/api/tables/demandes_remboursement/records', {
          data: { objet: 'Déplacement Lyon, novembre', montant: 184, justificatif: receiptKey },
        })
        expect(filed.status()).toBe(201)
        const id = String(((await filed.json()) as { id: string | number }).id)
        await signOut()
        await createAuthenticatedMember({ email: 'nicolas.petit-condition@cabinet-moreau.example' })
        const read = await request.get(`/api/tables/demandes_remboursement/records/${id}`)
        expect(read.status()).toBe(200)
        const served = JSON.stringify(await read.json())
        expect(served).toContain(receiptKey)
        expect(served).not.toContain('signedUrl')
        const corrected = await request.patch(`/api/tables/demandes_remboursement/records/${id}`, {
          data: { montant: 194, justificatif: receiptKey },
        })
        expect(corrected.status()).toBe(200)
        const row = await executeQuery(
          'SELECT montant, justificatif FROM demandes_remboursement WHERE objet = $1',
          ['Déplacement Lyon, novembre']
        )
        const stored = row.rows[0] as { readonly montant: unknown; readonly justificatif: unknown }
        expect(Number(stored.montant)).toBe(194)
        expect(JSON.stringify(stored.justificatif)).toContain(receiptKey)
        const swapped = await request.patch(`/api/tables/demandes_remboursement/records/${id}`, {
          data: { justificatif: otherReceipt },
        })
        expect(swapped.status()).toBe(400)
        expect(await swapped.text()).toContain(ATTACHMENT_REFUSAL)
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-REGRESSION-2: Set up the inbox app, an admin, and a message with no file', async () => {
        await startServerWithSchema(inboxApp, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
        await executeQuery(
          "INSERT INTO messages (sender, body) VALUES ('Maison Lefort', 'Voici le devis signé.')"
        )
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-007: Fail an automation record update naming a file outside the column bucket', async () => {
        await request.post('/api/automations/mirror-linkedin-attachment/webhook', {
          data: { sender: 'Maison Lefort', fileData: SIGNED_QUOTE_DATA_URI },
        })
        const runId = await latestRunIdOf(request, 'mirror-linkedin-attachment')
        const detail = await request.get(`/api/automations/runs/${runId}`)
        const run = (await detail.json()) as {
          readonly status: string
          readonly steps: readonly {
            readonly name: string
            readonly status: string
            readonly error?: string | null
          }[]
        }
        expect(run.status).toBe('failed')
        const attach = run.steps.find((step) => step.name === 'attachToMessage')
        expect(attach?.status).toBe('failed')
        expect(String(attach?.error)).toContain(ATTACHMENT_REFUSAL)
        const stored = await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [
          'Maison Lefort',
        ])
        const row = (stored.rows as ReadonlyArray<{ readonly attachment: unknown }>)[0]
        expect(row?.attachment ?? null).toBeNull()
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-008: Store an inline value on a single attachment column in its bucket', async () => {
        const created = await request.post('/api/tables/messages/records', {
          data: {
            sender: 'Atelier Duval',
            attachment: {
              name: 'devis-2026-118-signe.pdf',
              content: SIGNED_QUOTE_PDF.toString('base64'),
              mimeType: 'application/pdf',
            },
          },
        })
        expect(created.status()).toBe(201)
        const recordId = (await created.json()).id as number
        const read = await request.get(`/api/tables/messages/records/${recordId}`)
        const attachment = (await read.json()).fields.attachment as { readonly signedUrl: string }
        const download = await request.get(attachment.signedUrl)
        expect(download.status()).toBe(200)
        expect(Buffer.from(await download.body()).equals(SIGNED_QUOTE_PDF)).toBe(true)
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-009: Store inline values on a multiple attachments column in its bucket', async () => {
        const created = await request.post('/api/tables/messages/records', {
          data: {
            sender: 'Studio Exemple',
            surveys: [
              {
                name: 'releve-chantier-cuisine.pdf',
                content: SURVEY_KITCHEN_PDF.toString('base64'),
                mimeType: 'application/pdf',
              },
              {
                name: 'releve-chantier-salon.pdf',
                content: SURVEY_LIVING_ROOM_PDF.toString('base64'),
                mimeType: 'application/pdf',
              },
            ],
          },
        })
        expect(created.status()).toBe(201)
        const recordId = (await created.json()).id as number
        const read = await request.get(`/api/tables/messages/records/${recordId}`)
        const surveys = (await read.json()).fields.surveys as readonly {
          readonly signedUrl: string
        }[]
        expect(surveys).toHaveLength(2)
        for (const [index, expected] of [SURVEY_KITCHEN_PDF, SURVEY_LIVING_ROOM_PDF].entries()) {
          const download = await request.get(surveys[index]!.signedUrl)
          expect(download.status()).toBe(200)
          expect(Buffer.from(await download.body()).equals(expected)).toBe(true)
        }
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-010: Refuse an inline value whose content is not base64', async () => {
        const refused = await request.post('/api/tables/messages/records', {
          data: {
            sender: 'Menuiserie Roux',
            attachment: {
              name: 'devis-2026-119.pdf',
              content: 'Devis 2026-119, Menuiserie Roux : 1 240,00 € TTC.',
              mimeType: 'application/pdf',
            },
          },
        })
        expect(refused.status()).toBe(400)
        expect(await refused.text()).toContain('attachment')
        const written = await executeQuery(
          'SELECT COUNT(*) AS count FROM messages WHERE sender = $1',
          ['Menuiserie Roux']
        )
        expect(Number(written.count)).toBe(0)
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-011: Judge the triggering person under runAs', async () => {
        await startServerWithSchema(memberDeskInboxApp, { freshDatabase: true })
        await createAuthenticatedAdmin({
          email: 'claire.marceau@atelier-marceau.example',
          password: 'Marceau-Atelier-2026!',
        })
        await executeQuery(
          "INSERT INTO messages (sender, body) VALUES ('Maison Lefort', 'Voici le devis signé.'), ('Atelier Duval', 'Plan de la cuisine.')"
        )
        const contractKey = await uploadThroughApi(
          request,
          'message-attachments',
          'contrat-cadre-2026.pdf',
          'CONTRAT-CADRE-ATELIER-MARCEAU-2026-CONFIDENTIEL'
        )
        await signOut()
        await createAuthenticatedMember({ email: 'lucas.bernard@atelier-marceau.example' })
        await request.post('/api/automations/attach-as-sender/webhook', {
          data: { sender: 'Maison Lefort', fileKey: contractKey },
        })
        const attachmentOf = async (sender: string): Promise<unknown> =>
          (await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [sender]))
            .attachment ?? null
        expect(await attachmentOf('Maison Lefort')).toBeNull()
        await signOut()
        await signIn({
          email: 'claire.marceau@atelier-marceau.example',
          password: 'Marceau-Atelier-2026!',
        })
        const runId = await latestRunIdOf(request, 'attach-as-sender')
        const detail = await request.get(`/api/automations/runs/${runId}`)
        const run = (await detail.json()) as {
          readonly steps: readonly { readonly name: string; readonly error?: string | null }[]
        }
        const attach = run.steps.find((step) => step.name === 'attachContract')
        expect(String(attach?.error)).toContain(ATTACHMENT_REFUSAL)
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-012: Store an inline value an automation record step writes in the column bucket', async () => {
        await startServerWithSchema(inlineInboxApp, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
        await request.post('/api/automations/mirror-inline-attachment/webhook', {
          data: {
            sender: 'Maison Lefort',
            fileName: 'devis-2026-118-signe.pdf',
            fileContent: SIGNED_QUOTE_PDF.toString('base64'),
          },
        })
        const stored = await executeQuery('SELECT id FROM messages WHERE sender = $1', [
          'Maison Lefort',
        ])
        const read = await request.get(`/api/tables/messages/records/${String(stored.id)}`)
        const attachment = (await read.json()).fields.attachment as { readonly signedUrl: string }
        expect(attachment.signedUrl).toContain('/api/buckets/message-attachments/')
        const download = await request.get(attachment.signedUrl)
        expect(Buffer.from(await download.body()).equals(SIGNED_QUOTE_PDF)).toBe(true)
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-013: Refuse an inline value whose name is not a single file name', async () => {
        const contractKey = await uploadThroughApi(
          request,
          'message-attachments',
          'contrat-cadre-2026.pdf',
          'CONTRAT-CADRE-ATELIER-MARCEAU-2026'
        )
        const refused = await request.post('/api/tables/messages/records', {
          data: {
            sender: 'Menuiserie Roux',
            attachment: { name: `../${contractKey}`, content: SIGNED_QUOTE_PDF.toString('base64') },
          },
        })
        expect(refused.status()).toBe(400)
        const contract = await request.get(`/api/buckets/message-attachments/files/${contractKey}`)
        expect(await contract.text()).toBe('CONTRAT-CADRE-ATELIER-MARCEAU-2026')
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-014: A step writing as nobody attaches only a file its own run stored', async () => {
        await startServerWithSchema(noPersonInboxApp, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
        await executeQuery(
          "INSERT INTO messages (sender, body) VALUES ('Maison Lefort', 'Devis.'), ('Atelier Duval', 'Plan.')"
        )
        const contractKey = await uploadThroughApi(
          request,
          'message-attachments',
          'contrat-cadre-2026.pdf',
          'CONTRAT-CADRE-ATELIER-MARCEAU-2026-CONFIDENTIEL'
        )
        const attachmentOf = async (sender: string): Promise<unknown> =>
          (await executeQuery('SELECT attachment FROM messages WHERE sender = $1', [sender]))
            .attachment ?? null
        await request.post('/api/automations/store-then-attach/webhook', {
          data: { sender: 'Maison Lefort', fileData: SIGNED_QUOTE_DATA_URI },
        })
        expect(await attachmentOf('Maison Lefort')).not.toBeNull()
        const refused = await request.post('/api/automations/attach-as-app/webhook', {
          data: { sender: 'Atelier Duval', fileKey: contractKey },
        })
        expect(refused.status()).toBe(500)
        expect(await attachmentOf('Atelier Duval')).toBeNull()
      })

      await test.step("APP-BUCKETS-ATTACHMENT-REF-REGRESSION-3: a record names a chat upload never, and an engine-served avatar as its download is judged — APP-BUCKETS-ATTACHMENT-REF-015: a record write naming a chat upload's key is refused like a missing file, whoever made the upload and however the key is spelled, and nothing is written", async () => {
        await expectChatKeyReferenceRefused({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
          createAuthenticatedMember,
          signIn,
        })
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-016: a record write naming a file in the avatar bucket the engine serves on its own is judged as the files API judges a download of it, so a column bound to an undeclared avatars bucket takes the writer avatar', async () => {
        await expectAvatarReferenceJudgedAsDownload({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
          createAuthenticatedMember,
        })
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-REGRESSION-4: a step writing as nobody attaches no copy of a file that existed before its run — APP-BUCKETS-ATTACHMENT-REF-017: an automation step writing as nobody attaches no copy, move or upload its run made of a file that existed before the run, while a copy of bytes the run brought in still attaches', async () => {
        await expectDerivedFileNotAttachedAsNobody({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
          createAuthenticatedAdmin,
          signIn,
          signOut,
        })
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-018: an automation step writing as nobody attaches a file its run generated in no bucket and then uploaded into the column bucket, while a stored file staged the same way stays refused', async () => {
        await expectRunOutputUploadKeepsStanding({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
          createAuthenticatedAdmin,
        })
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-019: an automation step writing as nobody attaches a file a step built only from files its run brought in, and no page or archive built from a file that existed before the run', async () => {
        await expectDerivedFileNeedsRunInputs({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
          createAuthenticatedAdmin,
        })
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-020: an automation step writing as nobody attaches no upload from a URL of the app that serves a file stored before the run, a signed download link or a public bucket file, while an upload from a link to a file the run stored still attaches', async () => {
        await expectOwnUrlCarriesFileStanding({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
          createAuthenticatedAdmin,
        })
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-021: a key an automation run deleted or moved away no longer counts as its own, so a file another writer stores there during the run is not attached by a step writing as nobody, while the moved file still attaches', async () => {
        await expectGivenUpKeyNotOwn({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
          createAuthenticatedAdmin,
        })
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-022: a file an automation run stored before an approval still attaches as its own once the approval resumes the run, while a copy of a file that existed before the run stays refused after the resume', async () => {
        await expectPauseKeepsLedger({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
          createAuthenticatedAdmin,
        })
      })

      await test.step('APP-BUCKETS-ATTACHMENT-REF-030: an automation step writing as nobody attaches no upload from a link of another host that redirects to a file URL of the app serving a file stored before the run, while a link redirecting to a file the run stored still attaches', async () => {
        await expectRedirectToStoredFileCarriesStanding({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
          createAuthenticatedAdmin,
          mockServer,
        })
      })

      // -023 to -028 read the same client records: one boot for the records, one for the project.
      const clientFixtures = {
        startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
        request,
        executeQuery,
        createAuthenticatedAdmin,
      }

      const clients =
        await test.step('Setup: two clients, each with a signed contract stored before any run', () =>
          bootClientFiles(clientFixtures))

      let project: ClientFilesProject | undefined
      try {
        await test.step('APP-BUCKETS-ATTACHMENT-REF-023: a document or PDF step in a run nobody started attaches no file it built from a stored file of another record', async () => {
          await expectCutPageNotAttachedElsewhere(clientFixtures, clients)
        })

        await test.step('APP-BUCKETS-ATTACHMENT-REF-024: a document or PDF step in a run nobody started attaches no file built from an attachment of the same record into a field more people may read', async () => {
          await expectSameRecordWiderFieldRefused(clientFixtures, clients)
        })

        await test.step('APP-BUCKETS-ATTACHMENT-REF-025: a document or PDF step in a run nobody started attaches a file built from files its run brought in, an asset its configuration names, and an attachment of the same record read by no more people than the field it writes', async () => {
          await expectSameRecordClientFileAttached(clientFixtures, clients)
          project = await bootClientFilesProject(storage)
          await expectClientFileWithAssetTermsAttached(storage, project)
        })

        await test.step('APP-BUCKETS-ATTACHMENT-REF-026: a document or PDF step in a run nobody started attaches no file built from a file a business user stored in a bucket before the run', async () => {
          await expectLibraryTermsRefused(clientFixtures, clients)
        })

        await test.step('APP-BUCKETS-ATTACHMENT-REF-027: a document or PDF step in a run nobody started attaches no file built from an asset whose path the configuration does not write out', async () => {
          await expectCallChosenAssetRefused(storage, project)
        })

        await test.step('APP-BUCKETS-ATTACHMENT-REF-028: a document or PDF step in a run nobody started attaches no file built from an attachment only signed-in people read into a field of the same record a signed-out visitor reads', async () => {
          await expectPublicSheetRefused(clientFixtures, clients)
        })
      } finally {
        await project?.stop()
      }

      // The travel form, one boot per database.
      const submitTravel = (answers: Readonly<Record<string, unknown>>) =>
        request.post('/api/forms/travel/submissions', { data: { subject: 'Lyon', ...answers } })
      const nicolas = { email: 'nicolas.petit@cabinet-moreau.example', password: 'Nicolas123!' }

      for (const engine of DB_ENGINES) {
        let payslip = ''
        let own = ''

        await test.step(`APP-BUCKETS-ATTACHMENT-REF-035: a row of a repeating group naming a file out of reach is refused whole, on ${engine}`, async () => {
          // GIVEN: accounting stored a payslip and an archived receipt, and Nicolas his own receipt
          await startServerWithSchema(travelClaimsApp, travelOn(engine))
          await createAuthenticatedAdmin({ email: 'compta@cabinet-moreau.example' })
          payslip = await storeReceipt(request, 'paie', 'bulletin-aout.pdf')
          const archived = await storeReceipt(request, 'archives', 'note-2025.pdf')
          await signOut()
          await createAuthenticatedMember(nicolas)
          own = await storeReceipt(request, 'justificatifs', 'train-lyon.pdf')

          // WHEN: his second row names a file out of his reach, alone or in a list
          const answers = {
            payslip: await refusalOf(await submitTravel(inSecondRow({ payslip }))),
            archived: await refusalOf(await submitTravel(inSecondRow({ receipt: archived }))),
            missing: await refusalOf(await submitTravel(inSecondRow({ receipt: NONEXISTENT_KEY }))),
            listed: await refusalOf(await submitTravel(inSecondRow({ photos: [own, archived] }))),
          }

          // THEN: each is refused with the one sentence, naming the row's field
          expect(answers).toEqual({
            payslip: refused('payslip'),
            archived: refused('receipt'),
            missing: refused('receipt'),
            listed: refused('photos'),
          })

          // WHEN: the row is sent as the form's page sends it without scripts, then by a visitor
          await request.post('/api/forms/travel/submissions', {
            form: { subject: 'Lyon', 'expenses.0.label': 'Train', 'expenses.0.payslip': payslip },
            maxRedirects: 0,
          })
          await signOut()
          const visitor = await refusalOf(await submitTravel(inSecondRow({ receipt: own })))

          // THEN: she is refused the same way, and nothing of any submission is written
          expect(visitor).toEqual(refused('receipt'))
          expect(await filedCounts(executeQuery, engine)).toEqual(NOTHING_FILED)
        })

        await test.step(`APP-BUCKETS-ATTACHMENT-REF-037: a file an answer names is held to its column's types, size and number, on ${engine}`, async () => {
          // GIVEN: Nicolas stored a note, a scan heavier than the column takes, and two receipts more
          await signIn(nicolas)
          const note = await storeReceipt(request, 'justificatifs', 'note.txt')
          const heavy = await storeReceipt(request, 'justificatifs', 'scan-hotel.pdf', 4096)
          const taxi = await storeReceipt(request, 'justificatifs', 'taxi.pdf')
          const meal = await storeReceipt(request, 'justificatifs', 'repas.pdf')

          // WHEN: he names each where the column takes a PDF of 1 KB, or two files
          const refusals = [
            await refusalOf(await submitTravel({ ticket: note })),
            await refusalOf(await submitTravel({ ticket: heavy })),
            await refusalOf(await submitTravel(row({ receipt: note }))),
            await refusalOf(await submitTravel(row({ receipt: heavy }))),
            await refusalOf(await submitTravel(row({ photos: [own, taxi, meal] }))),
          ]

          // THEN: each is refused, naming the field that does not take it, and nothing is written
          expect(refusals).toEqual(
            [
              'ticket',
              'ticket',
              'expenses.0.receipt',
              'expenses.0.receipt',
              'expenses.0.photos',
            ].map((name) => ({ status: 400, fieldErrors: [{ name, message: expect.any(String) }] }))
          )
          expect(await filedCounts(executeQuery, engine)).toEqual(NOTHING_FILED)

          // WHEN: he names files the columns take
          const filed = await submitTravel({
            ticket: own,
            ...row({ receipt: taxi, photos: [taxi, meal] }),
          })

          // THEN: the claim and its expense are written
          expect(filed.status(), await filed.text()).toBe(201)
          expect(await filedCounts(executeQuery, engine)).toEqual({
            claims: 1,
            expenses: 1,
            entries: 1,
          })
        })

        await test.step(`APP-BUCKETS-ATTACHMENT-REF-036: a row kept in a draft is judged when the form is sent, on ${engine}`, async () => {
          /** Fill the first step with one expense, then send the form from its last step. */
          const fillThenSend = async (expense: Readonly<Record<string, unknown>>) => {
            const kept = await request.post('/api/forms/travel/steps/expenses/advance', {
              data: { subject: 'Lyon', expenses: [{ label: 'Draft', ...expense }] },
            })
            expect(kept.status(), await kept.text()).toBe(200)
            return request.post('/api/forms/travel/submissions', { data: { comment: 'Merci' } })
          }

          // WHEN: he names the payslip on the first step, then sends the form from the last one
          const sent = await fillThenSend({ payslip })

          // THEN: it is refused naming the row's field, and nothing more is written
          expect(await refusalOf(sent)).toEqual({
            status: 400,
            fieldErrors: [{ name: 'expenses.0.payslip', message: ATTACHMENT_REFUSAL }],
          })
          const { claims, expenses } = await filedCounts(executeQuery, engine)
          expect({ claims, expenses }).toEqual({ claims: 1, expenses: 1 })

          // WHEN: he corrects the row with his own receipt and sends it again
          const corrected = await fillThenSend({ receipt: own })

          // THEN: the expense is written with it
          expect(corrected.status(), await corrected.text()).toBe(201)
          const { rows } = await executeQuery(
            "SELECT receipt, payslip FROM expenses WHERE label = 'Draft'"
          )
          expect(rows).toEqual([{ receipt: own, payslip: null }])
        })
      }

      // The claims desk, one boot per database, its storage behind a service that can hold a write.
      const heldStore = await openHeldStore(storage.getEnv().STORAGE_S3_ENDPOINT!)
      const sent = { name: 'note.pdf', content: 'JVBERi0xLjcK' }
      const post = (path: string, data: unknown) => request.post(path, { data })
      const claim = async (fields: Readonly<Record<string, unknown>>) => {
        const filed = await post(CLAIMS, { fields })
        expect(filed.status(), await filed.text()).toBe(201)
        return ((await filed.json()) as { readonly id: string }).id
      }
      try {
        for (const engine of DB_ENGINES) {
          let payslip = ''
          let receipt = ''
          let deskUrl = ''

          await test.step(`APP-BUCKETS-ATTACHMENT-REF-038: a value naming a stored file is judged on every road, on ${engine}`, async () => {
            // GIVEN: a payslip only admins read, and Nicolas with a receipt of his own and a claim
            ;({ url: deskUrl } = await startServerWithSchema(claimsDeskApp, {
              ...travelOn(engine),
              ...{ useAi: true, useStorage: true },
              env: { MCP_ENABLED: 'true', STORAGE_S3_ENDPOINT: heldStore.url },
            }))
            await createAuthenticatedAdmin({ email: 'compta@cabinet-moreau.example' })
            payslip = await storeReceipt(request, 'paie', 'bulletin-aout.pdf')
            await signOut()
            await createAuthenticatedMember(nicolas)
            receipt = await storeReceipt(request, 'justificatifs', 'train.pdf')
            const { key: apiKey } = await createApiKey({ name: 'assistant' })
            const lyon = await claim({ subject: 'Lyon' })
            const byKey = { ...sent, key: payslip }
            const byUrl = { ...sent, url: `/api/buckets/paie/files/${payslip}` }

            // WHEN: he writes a value carrying a content and the payslip by each road
            const answers = [
              await post(CLAIMS, { fields: { subject: 'create', payslip: byKey } }),
              await request.patch(`${CLAIMS}/${lyon}`, { data: { fields: { payslip: byUrl } } }),
              await post(`${CLAIMS}/batch`, {
                records: [{ fields: { subject: 'batch', payslip: byKey } }],
              }),
              await request.patch(`${CLAIMS}/batch`, {
                data: { records: [{ id: lyon, fields: { payslip: byUrl } }] },
              }),
              await post(`${CLAIMS}/upsert`, {
                records: [{ fields: { subject: 'upsert', payslip: byKey } }],
                fieldsToMergeOn: ['subject'],
              }),
              await post(`${CLAIMS}/import`, {
                records: [{ fields: { subject: 'import', payslip: byKey } }],
              }),
              await post('/api/forms/claim/submissions', { subject: 'form', payslip: byKey }),
              await post('/api/forms/claim/submissions', {
                subject: 'row',
                expenses: [{ label: 'form row', payslip: byUrl }],
              }),
            ]
            await mcpClient.connect('http', asApiKey(apiKey))
            const byAssistant = (data: Readonly<Record<string, unknown>>) =>
              mcpClient.callToolRaw('desk_claims_create', { data })
            const byClerk = async (fields: Readonly<Record<string, unknown>>) => {
              const message = `File ${String(fields['subject'])}`
              await ai.seedToolCallResponse(
                message,
                [{ name: 'record.create', arguments: { table: 'claims', fields } }],
                { once: true }
              )
              await post('/api/ai/chat', { message, agent: 'clerk', sessionId: message })
            }
            const byRun = (subject: string, file: unknown) =>
              post('/api/automations/file-for-me/webhook', { subject, file })
            await byAssistant({ subject: 'mcp', payslip: byKey })
            await byClerk({ subject: 'chat', payslip: byKey })
            await byRun('run', byKey)

            // THEN: each refuses it with the one sentence, and no record names the payslip
            expect(await Promise.all(answers.map(answerOf))).toEqual(
              answers.map(() => ({ status: 400, refused: true }))
            )
            expect(await namingKey(executeQuery, payslip)).toEqual([])

            // THEN (control): the three roads that answer nothing were open, and a file sent as
            // its name and content alone is taken
            await byAssistant({ subject: 'mcp, no file' })
            await byClerk({ subject: 'chat, no file' })
            await byRun('run, no file', null)
            await claim({ subject: 'plain', receipt: sent })
            const { rows } = await executeQuery('SELECT subject FROM claims')
            expect(rows.map(({ subject }) => String(subject)).toSorted()).toEqual([
              'Lyon',
              'chat, no file',
              'mcp, no file',
              'plain',
              'run, no file',
            ])
          })

          await test.step(`APP-BUCKETS-ATTACHMENT-REF-039: a stored file stays while any record names it, on ${engine}`, async () => {
            // GIVEN: two claims naming one note, the first by a value that also carries a content
            const note = await storeReceipt(request, 'archives', 'note-2025.pdf')
            const alone = await storeReceipt(request, 'archives', 'note-2024.pdf')
            await claim({ subject: 'kept', archive: note })
            const second = await claim({ subject: 'cleared', archive: note })
            const third = await claim({ subject: 'cleared alone', archive: alone })
            const cell = JSON.stringify({ ...sent, key: note })
            await executeQuery(`UPDATE claims SET archive = '${cell}' WHERE subject = 'kept'`)

            // WHEN: the second claim lets the note go, and a third the note it alone names
            for (const id of [second, third]) {
              const cleared = await request.patch(`${CLAIMS}/${id}`, {
                data: { fields: { archive: null } },
              })
              expect(cleared.status(), await cleared.text()).toBe(200)
            }

            // THEN: the note the first claim names still downloads, and the other is gone
            const status = async (key: string) =>
              (await request.get(`/api/buckets/archives/files/${key}`)).status()
            expect([await status(note), await status(alone)]).toEqual([200, 404])
          })

          await test.step(`APP-BUCKETS-ATTACHMENT-REF-040: a form judges the values its table receives, on ${engine}`, async () => {
            // GIVEN: a claim whose mapped receipt is his own, open to edits, and a note in text
            const note = await storeReceipt(request, 'justificatifs', 'note.txt')
            const submit = (answers: Readonly<Record<string, unknown>>) =>
              post('/api/forms/by-reference/submissions', { subject: 'Nice', ...answers })
            const filed = await submit({ receipt_scan: receipt })
            expect(filed.status(), await filed.text()).toBe(201)
            const { editUrl } = (await filed.json()) as { readonly editUrl: string }
            const edited = await request.put(
              `/api/forms/by-reference/submissions/edit/${editUrl.split('/').at(-1) ?? ''}`,
              { data: { subject: 'Nice', receipt_scan: receipt, payslip_reference: payslip } }
            )
            const fromLink = await post(
              `/api/forms/from-a-link/submissions?payslip=${encodeURIComponent(payslip)}`,
              { subject: 'From a link' }
            )

            // THEN: a file he may not name, one that does not exist and a type the column does not
            // take are refused under the question, on the submission, the edit and the address
            const missing = await submit({ subject: 'Nantes', payslip_reference: NONEXISTENT_KEY })
            const typed = await submit({ subject: 'Niort', receipt_scan: note })
            expect([
              await refusalOf(await submit({ subject: 'Nevers', payslip_reference: payslip })),
              await refusalOf(missing),
              await refusalOf(edited),
              await refusalOf(fromLink),
              await refusalOf(typed),
            ]).toEqual([
              refusedUnder('payslip_reference'),
              refusedUnder('payslip_reference'),
              refusedUnder('payslip_reference'),
              refusedUnder('payslip'),
              refusedUnder('receipt_scan', expect.any(String)),
            ])

            // WHEN: a step is kept again, naming the payslip, while the form's photo is being stored
            const keepStep = (answer: string) =>
              post('/api/forms/in-two-steps/steps/payslip/keep', { payslip: answer })
            expect((await keepStep('')).status()).toBeLessThan(300)
            heldStore.hold()
            const sending = request.post('/api/forms/in-two-steps/submissions', {
              multipart: {
                subject: 'In two steps',
                photos: {
                  name: 'hotel.png',
                  mimeType: 'application/pdf',
                  buffer: Buffer.from('%PDF-1.7 hotel'),
                },
              },
            })
            await heldStore.arrived()
            expect((await keepStep(payslip)).status()).toBeLessThan(300)
            heldStore.release()

            // THEN: the claim holds the answers that were judged, or none
            expect([201, 400]).toContain((await sending).status())
            expect(await namingKey(executeQuery, payslip)).toEqual([])
          })

          await test.step(`APP-BUCKETS-ATTACHMENT-REF-041: a file question that fills no column names only a file its sender may, on ${engine}`, async () => {
            const visitor = await playwright.request.newContext({ baseURL: deskUrl })
            try {
              // GIVEN: a visitor sent a file of her own with her question
              const own = await visitor.post('/api/forms/question/submissions', {
                multipart: {
                  question: 'Is this one paid?',
                  document: {
                    name: 'facture.pdf',
                    mimeType: 'application/pdf',
                    buffer: Buffer.from('%PDF-1.7 facture'),
                  },
                },
              })
              expect(own.status(), await own.text()).toBe(201)
              const { editUrl } = (await own.json()) as { readonly editUrl: string }
              const edit = (data: Readonly<Record<string, unknown>>) =>
                visitor.put(
                  `/api/forms/question/submissions/edit/${editUrl.split('/').at(-1) ?? ''}`,
                  { data }
                )

              // WHEN: she, then Nicolas, answer by naming a stored file they may not
              const byUrl = { url: `/api/buckets/justificatifs/files/${receipt}` }
              const answers = [
                await refusalOf(await askNaming(visitor, receipt)),
                await refusalOf(await askNaming(visitor, byUrl)),
                await refusalOf(await askNaming(visitor, NONEXISTENT_KEY)),
                await refusalOf(await edit({ question: 'And it?', document: { key: receipt } })),
                await refusalOf(await askNaming(request, { key: payslip })),
              ]

              // THEN: each is refused under the question; her own file and his own receipt are kept
              expect(answers).toEqual(answers.map(() => refusedUnder('document')))
              expect((await edit({ question: 'Is this one paid yet?' })).status()).toBe(200)
              expect((await askNaming(request, { key: receipt })).status()).toBe(201)
              const ledger =
                engine === 'postgres' ? 'system.form_submissions' : 'system_form_submissions'
              const { rows } = await executeQuery(
                `SELECT CAST(data AS TEXT) AS data FROM ${ledger} WHERE form_name = 'question' ORDER BY submitted_at`
              )
              expect(rows.map(({ data }) => String(data))).toEqual([
                expect.stringContaining('facture.pdf'),
                expect.stringContaining(receipt),
              ])
            } finally {
              await visitor.dispose()
            }
          })
        }
      } finally {
        await heldStore.close()
      }

      // Last: it boots with a canonical address the other steps must not inherit.
      await test.step('APP-BUCKETS-ATTACHMENT-REF-029: an automation step writing as nobody attaches no upload from a file URL of the app reached on an address its canonical address does not name, when that URL serves a file stored before the run, while an upload of a file the run stored, and one from another host, still attach', async () => {
        await expectFileUrlOnUnnamedHostCarriesStanding({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
          createAuthenticatedAdmin,
          mockServer,
        })
      })
    }
  )
})

// ============================================================================
// The same reference check on every write road
// (APP-BUCKETS-ATTACHMENT-REF-031, -032)
//
// An edit saved through a form's edit link is checked as a first submission is, and a key a field
// already holds is no new reference on any update.
// ============================================================================

/** The reimbursement form, editable for two days after it is sent. */
const editableReimbursementApp = {
  ...reimbursementApp,
  forms: reimbursementApp.forms.map((form) => ({ ...form, editAfterSubmit: { window: '48h' } })),
}

test.describe('US-BUCKETS-CORE-OPERATIONS-006: the same reference check on every write road', () => {
  test(
    "APP-BUCKETS-ATTACHMENT-REF-031: saving through a form's edit link is checked as a first submission: a file the editor may not reach in the column's bucket is refused with the same 400 and the stored answer stays, while her own upload and the file the submission already holds are kept",
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: a payslip in the admin-only `paie` bucket
      await startServerWithSchema(editableReimbursementApp)
      await createAuthenticatedAdmin({ email: 'paie-edit@cabinet-moreau.example' })
      const payslipKey = await uploadThroughApi(
        request,
        'paie',
        'bulletin-2026-09-dupont.pdf',
        PAYSLIP_MARKER
      )

      // AND: Nicolas, a member, sent a claim with his own parking receipt
      await signOut()
      await createAuthenticatedMember({ email: 'nicolas.petit@cabinet-moreau.example' })
      const receiptKey = await uploadThroughApi(
        request,
        'justificatifs',
        'ticket-parking-orly-p4.pdf',
        'PARKING-ORLY-P4-2026-09-18-24-EUR'
      )
      const sent = await request.post('/api/forms/remboursement/submissions', {
        data: { objet: 'Parking Orly, séminaire Rennes', montant: 24, justificatif: receiptKey },
      })
      expect(sent.status()).toBe(201)
      const { editUrl } = (await sent.json()) as { readonly editUrl: string }
      const token = new URL(editUrl, 'http://x/').pathname.split('/').pop() ?? ''
      const edit = (fields: Readonly<Record<string, unknown>>) =>
        request.put(`/api/forms/remboursement/submissions/edit/${token}`, { data: fields })
      const storedReceipt = async () =>
        (
          (
            await executeQuery('SELECT justificatif FROM demandes_remboursement WHERE objet = $1', [
              'Parking Orly, séminaire Rennes',
            ])
          ).rows[0] as { readonly justificatif: unknown }
        ).justificatif

      // WHEN: his edit names the payslip in the receipt field
      const refused = await edit({
        objet: 'Parking Orly, séminaire Rennes',
        montant: 24,
        justificatif: payslipKey,
      })

      // THEN: it is refused with the first submission's refusal, and his answer stays
      expect(refused.status()).toBe(400)
      expect(await refused.text()).toContain(ATTACHMENT_REFUSAL)
      expect(JSON.stringify(await storedReceipt())).toContain(receiptKey)
      expect(JSON.stringify(await storedReceipt())).not.toContain(payslipKey)

      // WHEN (control): an edit that keeps the receipt he sent, changing the amount
      const kept = await edit({
        objet: 'Parking Orly, séminaire Rennes',
        montant: 26,
        justificatif: receiptKey,
      })

      // THEN (control): it is saved
      expect(kept.ok()).toBe(true)
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-032: an update that sends back the key a field already holds is no new reference and is written, even for a writer who may not download that file, while naming another file she may not reach stays refused',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: an admin filed a claim with the employee's payslip, stored in `paie`
      await startServerWithSchema(reimbursementApp)
      await createAuthenticatedAdmin({ email: 'paie-held@cabinet-moreau.example' })
      const payslipKey = await uploadThroughApi(
        request,
        'paie',
        'bulletin-2026-10-dupont.pdf',
        PAYSLIP_MARKER
      )
      const otherPayslip = await uploadThroughApi(
        request,
        'paie',
        'bulletin-2026-10-martin.pdf',
        'BULLETIN-DE-PAIE-OCTOBRE-2026-MARTIN'
      )
      const filed = await request.post('/api/tables/demandes_remboursement/records', {
        data: { objet: 'Avance sur frais, octobre', montant: 300, bulletin_paie: payslipKey },
      })
      expect(filed.status()).toBe(201)
      const id = String(((await filed.json()) as { id: string | number }).id)

      // WHEN: Nicolas, a member who may update claims but not download payslips,
      //       corrects the amount and sends the payslip key back as it is
      await signOut()
      await createAuthenticatedMember({ email: 'nicolas.petit@cabinet-moreau.example' })
      const corrected = await request.patch(`/api/tables/demandes_remboursement/records/${id}`, {
        data: { montant: 320, bulletin_paie: payslipKey },
      })

      // THEN: the correction is written, and the field still holds that payslip
      expect(corrected.status()).toBe(200)
      const row = await executeQuery(
        'SELECT montant, bulletin_paie FROM demandes_remboursement WHERE objet = $1',
        ['Avance sur frais, octobre']
      )
      const stored = row.rows[0] as { readonly montant: unknown; readonly bulletin_paie: unknown }
      expect(Number(stored.montant)).toBe(320)
      expect(JSON.stringify(stored.bulletin_paie)).toContain(payslipKey)

      // WHEN (control): he names another payslip in that field
      const swapped = await request.patch(`/api/tables/demandes_remboursement/records/${id}`, {
        data: { bulletin_paie: otherPayslip },
      })

      // THEN (control): it is refused with the one refusal, and the field is unchanged
      expect(swapped.status()).toBe(400)
      expect(await swapped.text()).toContain(ATTACHMENT_REFUSAL)
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-033: on an attachment field the writer may write but not read, a key the field holds and a key it does not hold are refused alike, so the answer says nothing about the stored value',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: payslips only an admin reads, written by members as well, beside the receipts
      await startServerWithSchema({
        ...reimbursementApp,
        tables: reimbursementApp.tables.map((table) => ({
          ...table,
          permissions: {
            ...table.permissions,
            fields: [{ field: 'bulletin_paie', read: ['admin'], write: ['admin', 'member'] }],
          },
        })),
      })
      await createAuthenticatedAdmin({ email: 'paie-hidden@cabinet-moreau.example' })
      const heldKey = await uploadThroughApi(
        request,
        'paie',
        'bulletin-2026-11-dupont.pdf',
        PAYSLIP_MARKER
      )
      const otherKey = await uploadThroughApi(
        request,
        'paie',
        'bulletin-2026-11-martin.pdf',
        'BULLETIN-DE-PAIE-NOVEMBRE-2026-MARTIN'
      )
      const filed = await request.post('/api/tables/demandes_remboursement/records', {
        data: { objet: 'Avance sur frais, novembre', montant: 300, bulletin_paie: heldKey },
      })
      expect(filed.status()).toBe(201)
      const id = String(((await filed.json()) as { id: string | number }).id)

      // WHEN: Nicolas, a member who may write the payslip field but not read it,
      //       sends the key it holds, then a key it does not hold
      await signOut()
      await createAuthenticatedMember({ email: 'nicolas.petit@cabinet-moreau.example' })
      const update = (key: string) =>
        request.patch(`/api/tables/demandes_remboursement/records/${id}`, {
          data: { montant: 320, bulletin_paie: key },
        })
      const held = await update(heldKey)
      const unheld = await update(otherKey)

      // THEN: both are refused with the one refusal, byte for byte alike
      expect(held.status()).toBe(400)
      expect(await held.text()).toContain(ATTACHMENT_REFUSAL)
      expect(unheld.status()).toBe(held.status())
      expect(await unheld.text()).toBe(await held.text())
    }
  )

  test(
    "APP-BUCKETS-ATTACHMENT-REF-034: a held key whose file the bucket's download condition hides from the writer is served to her without a link, and sending it back unchanged is written, while naming another hidden file stays refused",
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: receipts a member may download only when she stored them herself
      await startServerWithSchema({
        ...reimbursementApp,
        buckets: reimbursementApp.buckets.map((bucket) =>
          bucket.name === 'justificatifs'
            ? {
                ...bucket,
                permissions: {
                  ...bucket.permissions,
                  fileRules: {
                    download: {
                      when: { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' },
                    },
                  },
                },
              }
            : bucket
        ),
      })
      await createAuthenticatedAdmin({ email: 'compta@cabinet-moreau.example' })
      const receiptKey = await uploadThroughApi(
        request,
        'justificatifs',
        'facture-hotel-lyon-2026-11.pdf',
        'FACTURE-HOTEL-LYON-NOVEMBRE-2026-184-EUR'
      )
      const otherReceipt = await uploadThroughApi(
        request,
        'justificatifs',
        'facture-train-paris-2026-11.pdf',
        'FACTURE-TRAIN-PARIS-NOVEMBRE-2026-96-EUR'
      )
      const filed = await request.post('/api/tables/demandes_remboursement/records', {
        data: { objet: 'Déplacement Lyon, novembre', montant: 184, justificatif: receiptKey },
      })
      expect(filed.status()).toBe(201)
      const id = String(((await filed.json()) as { id: string | number }).id)

      // WHEN: Nicolas, a member, reads the claim the accountant filed
      await signOut()
      await createAuthenticatedMember({ email: 'nicolas.petit@cabinet-moreau.example' })
      const read = await request.get(`/api/tables/demandes_remboursement/records/${id}`)

      // THEN: the receipt is served with its key and without a link
      expect(read.status()).toBe(200)
      const served = JSON.stringify(await read.json())
      expect(served).toContain(receiptKey)
      expect(served).not.toContain('signedUrl')

      // WHEN: he corrects the amount, sending the receipt back as he was served it
      const corrected = await request.patch(`/api/tables/demandes_remboursement/records/${id}`, {
        data: { montant: 194, justificatif: receiptKey },
      })

      // THEN: the correction is written, and the field still holds that receipt
      expect(corrected.status()).toBe(200)
      const row = await executeQuery(
        'SELECT montant, justificatif FROM demandes_remboursement WHERE objet = $1',
        ['Déplacement Lyon, novembre']
      )
      const stored = row.rows[0] as { readonly montant: unknown; readonly justificatif: unknown }
      expect(Number(stored.montant)).toBe(194)
      expect(JSON.stringify(stored.justificatif)).toContain(receiptKey)

      // WHEN (control): he names another receipt the condition hides from him
      const swapped = await request.patch(`/api/tables/demandes_remboursement/records/${id}`, {
        data: { justificatif: otherReceipt },
      })

      // THEN (control): it is refused with the one refusal
      expect(swapped.status()).toBe(400)
      expect(await swapped.text()).toContain(ATTACHMENT_REFUSAL)
    }
  )
})

/**
 * `-035` to `-037` — the same desk's travel form, open to anybody: one claim,
 * and one expense per row of a repeating group, each a record of its own with
 * its receipt, its payslip and its photos.
 */
const travelClaimsApp = {
  name: 'cabinet-moreau-deplacements',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: reimbursementApp.buckets,
  tables: [
    {
      id: 1,
      name: 'claims',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' },
        { id: 2, name: 'comment', type: 'single-line-text' },
        {
          id: 3,
          name: 'ticket',
          type: 'single-attachment',
          bucket: 'justificatifs',
          allowedFileTypes: ['application/pdf'],
          maxFileSize: 1024,
        },
      ],
    },
    {
      id: 2,
      name: 'expenses',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        {
          id: 2,
          name: 'claim',
          type: 'relationship',
          relatedTable: 'claims',
          relationType: 'many-to-one',
        },
        {
          id: 3,
          name: 'receipt',
          type: 'single-attachment',
          bucket: 'justificatifs',
          allowedFileTypes: ['application/pdf'],
          maxFileSize: 1024,
        },
        { id: 4, name: 'payslip', type: 'single-attachment', bucket: 'paie' },
        {
          id: 5,
          name: 'photos',
          type: 'multiple-attachments',
          bucket: 'justificatifs',
          maxFiles: 2,
        },
        { id: 6, name: 'created_by', type: 'created-by' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'travel',
      title: 'Travel expenses',
      submitTo: { table: 'claims' },
      access: { require: 'all' },
      layout: 'multi-step',
      fields: [
        { kind: 'table-field', column: 'subject' },
        { kind: 'table-field', column: 'ticket' },
        {
          kind: 'repeat',
          name: 'expenses',
          label: 'Expenses',
          rowLabel: 'Expense',
          table: 'expenses',
          link: 'claim',
          maxRows: 5,
          fields: [
            { kind: 'table-field', column: 'label' },
            { kind: 'table-field', column: 'receipt' },
            { kind: 'table-field', column: 'payslip' },
            { kind: 'table-field', column: 'photos' },
          ],
        },
        { kind: 'table-field', column: 'comment' },
      ],
      steps: [
        { id: 'expenses', fields: ['subject', 'ticket', 'expenses'] },
        { id: 'comment', fields: ['comment'] },
      ],
    },
  ],
} as unknown as AppEncoded

/** Boot the travel form on one engine: PostgreSQL with the S3 store, SQLite with files on the disk. */
const travelOn = (databaseEngine: DbEngine) =>
  ({
    databaseEngine,
    freshDatabase: true,
    useStorage: databaseEngine === 'postgres',
    mode: 'spawn',
  }) as const

/** Store a file of `size` bytes in `bucket`, and answer its key. */
const storeReceipt = async (
  request: APIRequestContext,
  bucket: string,
  name: string,
  size = 64
): Promise<string> => {
  const upload = await request.post(`/api/buckets/${bucket}/files`, {
    multipart: {
      file: {
        name,
        mimeType: name.endsWith('.pdf') ? 'application/pdf' : 'text/plain',
        buffer: Buffer.from('%PDF-1.7 '.padEnd(size, 'x')),
      },
    },
  })
  expect(upload.status(), await upload.text()).toBe(201)
  return ((await upload.json()) as { readonly key: string }).key
}

/** What a refused submission says: its status, and each field it names with its message. */
const refusalOf = async (response: APIResponse) => ({
  status: response.status(),
  fieldErrors: ((await response.json()) as { readonly fieldErrors?: unknown }).fieldErrors,
})

/** The claims, the expenses and the entries of the submissions list the desk holds. */
const filedCounts = async (
  executeQuery: ExecuteQueryFn,
  engine: DbEngine
): Promise<Readonly<Record<string, number>>> => {
  const ledger = engine === 'postgres' ? 'system.form_submissions' : 'system_form_submissions'
  const { rows } = await executeQuery(
    `SELECT (SELECT count(*) FROM claims) AS claims, (SELECT count(*) FROM expenses) AS expenses, (SELECT count(*) FROM ${ledger}) AS entries`
  )
  return Object.fromEntries(Object.entries(rows[0] ?? {}).map(([name, n]) => [name, Number(n)]))
}

/** The refusal of a file named in the second expense row, under that row's field. */
const refused = (column: string) => ({
  status: 400,
  fieldErrors: [{ name: `expenses.1.${column}`, message: ATTACHMENT_REFUSAL }],
})

/** The answers of a claim with one expense row. */
const row = (expense: Readonly<Record<string, unknown>>) => ({
  expenses: [{ label: 'Hotel', ...expense }],
})

/** The answers of a claim whose second expense row is the one under test. */
const inSecondRow = (expense: Readonly<Record<string, unknown>>) => ({
  expenses: [{ label: 'Hotel' }, { label: 'Train', ...expense }],
})

const NOTHING_FILED = { claims: 0, expenses: 0, entries: 0 } as const

test.describe('US-BUCKETS-CORE-OPERATIONS-006: a file named in a row of a form', () => {
  test(
    'APP-BUCKETS-ATTACHMENT-REF-035: a row of a repeating group naming a file the submitter may not reach is refused as a record naming it is, and nothing of the submission is written',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      const submit = (row: Readonly<Record<string, unknown>>) =>
        request.post('/api/forms/travel/submissions', {
          data: { subject: 'Lyon', expenses: [{ label: 'Hotel' }, { label: 'Train', ...row }] },
        })

      for (const engine of DB_ENGINES) {
        // GIVEN: accounting stored a payslip and an archived receipt, and Nicolas his own receipt
        await startServerWithSchema(travelClaimsApp, travelOn(engine))
        await createAuthenticatedAdmin({ email: 'compta@cabinet-moreau.example' })
        const payslip = await storeReceipt(request, 'paie', 'bulletin-aout.pdf')
        const archived = await storeReceipt(request, 'archives', 'note-2025.pdf')
        await signOut()
        await createAuthenticatedMember({ email: 'nicolas.petit@cabinet-moreau.example' })
        const own = await storeReceipt(request, 'justificatifs', 'train-lyon.pdf')

        // WHEN: his second row names a payslip only admins read, a file of another bucket, a file
        // nothing holds, then a list holding one of them
        const answers = {
          payslip: await refusalOf(await submit({ payslip })),
          archived: await refusalOf(await submit({ receipt: archived })),
          missing: await refusalOf(await submit({ receipt: NONEXISTENT_KEY })),
          listed: await refusalOf(await submit({ photos: [own, archived] })),
        }

        // THEN: each is refused with the one sentence, naming the row's field and nothing more
        expect(answers, engine).toEqual({
          payslip: refused('payslip'),
          archived: refused('receipt'),
          missing: refused('receipt'),
          listed: refused('photos'),
        })

        // WHEN: the row is sent as the form's page sends it without scripts
        await request.post('/api/forms/travel/submissions', {
          form: { subject: 'Lyon', 'expenses.0.label': 'Train', 'expenses.0.payslip': payslip },
          maxRedirects: 0,
        })

        // THEN: nothing of it is written, nor of the submissions before it
        expect(await filedCounts(executeQuery, engine), engine).toEqual(NOTHING_FILED)

        // WHEN: a visitor who is not signed in names Nicolas's receipt
        await signOut()
        const visitor = await refusalOf(await submit({ receipt: own }))

        // THEN: she is refused the same way, and nothing is written
        expect(visitor, engine).toEqual(refused('receipt'))
        expect(await filedCounts(executeQuery, engine), engine).toEqual(NOTHING_FILED)
      }
    }
  )

  test(
    "APP-BUCKETS-ATTACHMENT-REF-036: a row kept in a draft is judged when the form is sent, so a file the submitter may not reach is refused there too, and a row naming the submitter's own file is written",
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      /** Fill the first step with one expense, then send the form from its last step. */
      const fillThenSend = async (expense: Readonly<Record<string, unknown>>) => {
        const kept = await request.post('/api/forms/travel/steps/expenses/advance', {
          data: { subject: 'Lyon', expenses: [expense] },
        })
        expect(kept.status(), await kept.text()).toBe(200)
        return request.post('/api/forms/travel/submissions', { data: { comment: 'Merci' } })
      }

      for (const engine of DB_ENGINES) {
        // GIVEN: a payslip only admins read, and Nicolas's own receipt
        await startServerWithSchema(travelClaimsApp, travelOn(engine))
        await createAuthenticatedAdmin({ email: 'compta@cabinet-moreau.example' })
        const payslip = await storeReceipt(request, 'paie', 'bulletin-aout.pdf')
        await signOut()
        await createAuthenticatedMember({ email: 'nicolas.petit@cabinet-moreau.example' })
        const own = await storeReceipt(request, 'justificatifs', 'train-lyon.pdf')

        // WHEN: he names the payslip on the first step, then sends the form from the last one
        const sent = await fillThenSend({ label: 'Train', payslip })

        // THEN: it is refused naming the row's field, and nothing is written
        expect(await refusalOf(sent), engine).toEqual({
          status: 400,
          fieldErrors: [{ name: 'expenses.0.payslip', message: ATTACHMENT_REFUSAL }],
        })
        const { claims, expenses } = await filedCounts(executeQuery, engine)
        expect({ claims, expenses }, engine).toEqual({ claims: 0, expenses: 0 })

        // WHEN (control): he corrects the row with his own receipt and sends it again
        const corrected = await fillThenSend({ label: 'Train', receipt: own })

        // THEN (control): the expense is written with it
        expect(corrected.status(), await corrected.text()).toBe(201)
        const { rows } = await executeQuery('SELECT label, receipt, payslip FROM expenses')
        expect(rows).toEqual([{ label: 'Train', receipt: own, payslip: null }])
      }
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-037: a stored file a form answer names is held to the types, the size and the number its column takes, at the top of the form and in a row',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: Nicolas stored a note, a scan heavier than the column takes, and three receipts
        await startServerWithSchema(travelClaimsApp, travelOn(engine))
        await createAuthenticatedMember({ email: 'nicolas.petit@cabinet-moreau.example' })
        const note = await storeReceipt(request, 'justificatifs', 'note.txt')
        const heavy = await storeReceipt(request, 'justificatifs', 'scan-hotel.pdf', 4096)
        const receipts = [
          await storeReceipt(request, 'justificatifs', 'train.pdf'),
          await storeReceipt(request, 'justificatifs', 'taxi.pdf'),
          await storeReceipt(request, 'justificatifs', 'repas.pdf'),
        ]
        const submit = (answers: Readonly<Record<string, unknown>>) =>
          request.post('/api/forms/travel/submissions', { data: { subject: 'Lyon', ...answers } })

        // WHEN: he names each where the column takes a PDF of 1 KB, or two files
        const answers = {
          'ticket: type': await refusalOf(await submit({ ticket: note })),
          'ticket: size': await refusalOf(await submit({ ticket: heavy })),
          'row: type': await refusalOf(await submit(row({ receipt: note }))),
          'row: size': await refusalOf(await submit(row({ receipt: heavy }))),
          'row: number': await refusalOf(await submit(row({ photos: receipts }))),
        }

        // THEN: each is refused, naming the field that does not take it, and nothing is written
        const naming = (name: string) => ({
          status: 400,
          fieldErrors: [{ name, message: expect.any(String) }],
        })
        expect(answers, engine).toEqual({
          'ticket: type': naming('ticket'),
          'ticket: size': naming('ticket'),
          'row: type': naming('expenses.0.receipt'),
          'row: size': naming('expenses.0.receipt'),
          'row: number': naming('expenses.0.photos'),
        })
        expect(await filedCounts(executeQuery, engine), engine).toEqual(NOTHING_FILED)

        // WHEN (control): he names files the columns take
        const [ticket, receipt, meal] = receipts
        const filed = await submit({ ticket, ...row({ receipt, photos: [receipt, meal] }) })

        // THEN (control): the claim and its expense are written
        expect(filed.status(), await filed.text()).toBe(201)
        expect(await filedCounts(executeQuery, engine), engine).toEqual({
          claims: 1,
          expenses: 1,
          entries: 1,
        })
      }
    }
  )
})

/**
 * `-038` to `-041` — the claims desk once more, on every road a claim may be
 * filed by: the payslip is read by admins alone, the receipt is a PDF of 1 KB.
 */
const CLAIMS = '/api/tables/claims/records'

const claimsDeskApp = {
  name: 'desk',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  buckets: [
    ...reimbursementApp.buckets.filter(({ name }) => name !== 'archives'),
    {
      name: 'archives',
      permissions: {
        upload: ['admin', 'member'],
        download: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'claims',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text', unique: true },
        { id: 2, name: 'payslip', type: 'single-attachment', bucket: 'paie' },
        {
          id: 3,
          name: 'receipt',
          type: 'single-attachment',
          bucket: 'justificatifs',
          allowedFileTypes: ['application/pdf'],
          maxFileSize: 1024,
        },
        { id: 4, name: 'photos', type: 'multiple-attachments', bucket: 'justificatifs' },
        { id: 5, name: 'archive', type: 'single-attachment', bucket: 'archives' },
      ],
    },
    {
      id: 2,
      name: 'expenses',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        {
          id: 2,
          name: 'claim',
          type: 'relationship',
          relatedTable: 'claims',
          relationType: 'many-to-one',
        },
        { id: 3, name: 'payslip', type: 'single-attachment', bucket: 'paie' },
        { id: 4, name: 'created_by', type: 'created-by' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'claim',
      title: 'File a claim',
      submitTo: { table: 'claims' },
      access: { require: 'all' },
      fields: [
        { kind: 'table-field', column: 'subject' },
        { kind: 'table-field', column: 'payslip' },
        {
          kind: 'repeat',
          name: 'expenses',
          label: 'Expenses',
          rowLabel: 'Expense',
          table: 'expenses',
          link: 'claim',
          maxRows: 5,
          fields: [
            { kind: 'table-field', column: 'label' },
            { kind: 'table-field', column: 'payslip' },
          ],
        },
      ],
    },
    {
      id: 2,
      name: 'by-reference',
      title: 'File a claim by reference',
      submitTo: {
        table: 'claims',
        mapping: { payslip_reference: 'payslip', receipt_scan: 'receipt' },
      },
      access: { require: 'all' },
      editAfterSubmit: { window: '48h' },
      fields: [
        { kind: 'table-field', column: 'subject' },
        {
          kind: 'standalone',
          name: 'payslip_reference',
          label: 'Payslip reference',
          inputType: 'short-text',
        },
        { kind: 'standalone', name: 'receipt_scan', label: 'Receipt', inputType: 'attachment' },
      ],
    },
    {
      id: 3,
      name: 'from-a-link',
      title: 'File a claim from a link',
      submitTo: { table: 'claims' },
      access: { require: 'all' },
      fields: [
        { kind: 'table-field', column: 'subject' },
        { kind: 'table-field', column: 'payslip', hidden: true, defaultValue: '$query.payslip' },
      ],
    },
    {
      id: 4,
      name: 'in-two-steps',
      title: 'File a claim in two steps',
      submitTo: { table: 'claims' },
      layout: 'multi-step',
      fields: [
        { kind: 'table-field', column: 'payslip' },
        { kind: 'table-field', column: 'subject' },
        { kind: 'table-field', column: 'photos' },
      ],
      steps: [
        { id: 'payslip', fields: ['payslip'] },
        { id: 'claim', fields: ['subject', 'photos'] },
      ],
    },
    {
      id: 5,
      name: 'question',
      title: 'Ask accounting',
      submitTo: {},
      access: { require: 'all' },
      editAfterSubmit: { window: '48h' },
      fields: [
        { kind: 'standalone', name: 'question', label: 'Question', inputType: 'short-text' },
        { kind: 'standalone', name: 'document', label: 'Document', inputType: 'attachment' },
      ],
    },
  ],
  automations: [
    {
      name: 'file-for-me',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'file',
          type: 'record',
          operator: 'create',
          props: {
            table: 'claims',
            data: { subject: '{{trigger.data.subject}}', payslip: '{{trigger.data.file}}' },
            runAs: 'triggering-user',
          },
        },
      ],
    },
  ],
  agents: [
    {
      name: 'clerk',
      role: 'member',
      systemPrompt: 'You file claims for whoever asks.',
      tools: { tables: ['claims'], actions: ['record.create'] },
      approval: { mode: 'none' },
      permissions: { type: 'agent', trigger: 'authenticated' },
    },
  ],
} as unknown as AppEncoded

/** What a road answered: its status, the refusal if it said it, and never the file's address. */
const answerOf = async (response: APIResponse) => {
  const body = await response.text()
  return { status: response.status(), refused: body.includes(ATTACHMENT_REFUSAL) }
}

/** The claims whose payslip or receipt cell names `key`, by subject, and the expenses. */
const namingKey = async (executeQuery: ExecuteQueryFn, key: string): Promise<readonly string[]> => {
  const { rows } = await executeQuery(
    `SELECT subject AS at FROM claims WHERE CAST(payslip AS TEXT) LIKE '%${key}%' OR CAST(receipt AS TEXT) LIKE '%${key}%'
     UNION ALL SELECT label AS at FROM expenses WHERE CAST(payslip AS TEXT) LIKE '%${key}%' ORDER BY at`
  )
  return rows.map(({ at }) => String(at))
}

/** A form's refusal of the answer to `name`. */
const refusedUnder = (name: string, message: unknown = ATTACHMENT_REFUSAL) => ({
  status: 400,
  fieldErrors: [{ name, message }],
})

/** Ask accounting a question, its document answered by naming `document`. */
const askNaming = (sender: APIRequestContext, document: unknown): Promise<APIResponse> =>
  sender.post('/api/forms/question/submissions', {
    data: { question: 'Is this one paid?', document },
  })

test.describe('US-BUCKETS-CORE-OPERATIONS-006: the value a write stores is the value judged', () => {
  test(
    'APP-BUCKETS-ATTACHMENT-REF-038: a value that names a stored file is judged on every road that writes a record, whatever else the value carries, while a file sent as its name and content alone still names none',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      signOut,
      mcpClient,
      ai,
    }) => {
      test.setTimeout(120_000)
      for (const engine of DB_ENGINES) {
        // GIVEN: accounting stored a payslip only admins read, and Nicolas has two claims
        await startServerWithSchema(claimsDeskApp, {
          ...travelOn(engine),
          useAi: true,
          env: { MCP_ENABLED: 'true' },
        })
        await createAuthenticatedAdmin({ email: 'compta@cabinet-moreau.example' })
        const payslip = await storeReceipt(request, 'paie', 'bulletin-aout.pdf')
        await signOut()
        await createAuthenticatedMember({ email: 'nicolas.petit@cabinet-moreau.example' })
        const { key: apiKey } = await createApiKey({ name: 'assistant' })
        const claim = async (subject: string) => {
          const filed = await request.post(CLAIMS, { data: { fields: { subject } } })
          expect(filed.status(), await filed.text()).toBe(201)
          return ((await filed.json()) as { readonly id: string }).id
        }
        const [edited, batchEdited] = [await claim('Lyon'), await claim('Lille')]

        // GIVEN: a value carrying a name, a content and the payslip, by its key or its address
        const sent = { name: 'note.pdf', content: 'JVBERi0xLjcK' }
        const byKey = { ...sent, key: payslip }
        const byUrl = { ...sent, url: `/api/buckets/paie/files/${payslip}` }

        // WHEN: he writes it by each road
        const post = (path: string, data: unknown) => request.post(path, { data })
        const answers = {
          create: await answerOf(
            await post(CLAIMS, { fields: { subject: 'create', payslip: byKey } })
          ),
          'create, by address': await answerOf(
            await post(CLAIMS, { fields: { subject: 'create-url', payslip: byUrl } })
          ),
          update: await answerOf(
            await request.patch(`${CLAIMS}/${edited}`, { data: { fields: { payslip: byKey } } })
          ),
          'batch create': await answerOf(
            await post(`${CLAIMS}/batch`, {
              records: [{ fields: { subject: 'batch', payslip: byKey } }],
            })
          ),
          'batch update': await answerOf(
            await request.patch(`${CLAIMS}/batch`, {
              data: { records: [{ id: batchEdited, fields: { payslip: byUrl } }] },
            })
          ),
          upsert: await answerOf(
            await post(`${CLAIMS}/upsert`, {
              records: [{ fields: { subject: 'upsert', payslip: byKey } }],
              fieldsToMergeOn: ['subject'],
            })
          ),
          import: await answerOf(
            await post(`${CLAIMS}/import`, {
              records: [{ fields: { subject: 'import', payslip: byKey } }],
            })
          ),
          form: await answerOf(
            await post('/api/forms/claim/submissions', { subject: 'form', payslip: byKey })
          ),
          'form row': await answerOf(
            await post('/api/forms/claim/submissions', {
              subject: 'row',
              expenses: [{ label: 'form row', payslip: byUrl }],
            })
          ),
        }
        await mcpClient.connect('http', asApiKey(apiKey))
        await mcpClient.callToolRaw('desk_claims_create', {
          data: { subject: 'mcp', payslip: byKey },
        })
        const chat = async (subject: string, fields: Readonly<Record<string, unknown>>) => {
          await ai.seedToolCallResponse(
            `File ${subject}`,
            [{ name: 'record.create', arguments: { table: 'claims', fields } }],
            { once: true }
          )
          await post('/api/ai/chat', {
            message: `File ${subject}`,
            agent: 'clerk',
            sessionId: subject,
          })
        }
        await chat('chat', { subject: 'chat', payslip: byKey })
        const run = (subject: string, file: unknown) =>
          post('/api/automations/file-for-me/webhook', { subject, file })
        await run('run', byKey)

        // THEN: each road refuses it with the one sentence, and no record names the payslip
        const refusedAlike = { status: 400, refused: true }
        expect(answers, engine).toEqual(
          Object.fromEntries(Object.keys(answers).map((road) => [road, refusedAlike]))
        )
        expect(await namingKey(executeQuery, payslip), engine).toEqual([])
        const { rows } = await executeQuery('SELECT subject FROM claims ORDER BY subject')
        expect(
          rows.map(({ subject }) => subject),
          engine
        ).toEqual(['Lille', 'Lyon'])

        // WHEN (control): his assistant, the clerk and the automation file a claim with no payslip
        await mcpClient.callToolRaw('desk_claims_create', { data: { subject: 'mcp, no file' } })
        await chat('chat, no file', { subject: 'chat, no file' })
        await run('run, no file', null)

        // THEN (control): each of the three roads was open
        const opened = await executeQuery(
          "SELECT subject FROM claims WHERE subject LIKE '%, no file' ORDER BY subject"
        )
        expect(
          opened.rows.map(({ subject }) => subject),
          engine
        ).toEqual(['chat, no file', 'mcp, no file', 'run, no file'])

        // WHEN (control): he sends a name and a content alone, and nothing else
        const plain = {
          create: (await post(CLAIMS, { fields: { subject: 'plain', receipt: sent } })).status(),
          'batch create': (
            await post(`${CLAIMS}/batch`, {
              records: [{ fields: { subject: 'plain-batch', receipt: sent } }],
            })
          ).status(),
          upsert: (
            await post(`${CLAIMS}/upsert`, {
              records: [{ fields: { subject: 'plain-upsert', receipt: sent } }],
              fieldsToMergeOn: ['subject'],
            })
          ).status(),
        }

        // THEN (control): it is taken
        expect(plain, engine).toEqual({ create: 201, 'batch create': 201, upsert: 200 })
      }
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-039: a stored file stays while any record names it, whatever else the value naming it carries',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: two claims naming one archived note, the first by a value that also carries a
        // name and a content, as an earlier version kept it
        await startServerWithSchema(claimsDeskApp, travelOn(engine))
        await createAuthenticatedMember({ email: 'nicolas.petit@cabinet-moreau.example' })
        const note = await storeReceipt(request, 'archives', 'note-2025.pdf')
        const alone = await storeReceipt(request, 'archives', 'note-2024.pdf')
        const file = async (subject: string, archive: string) => {
          const filed = await request.post(CLAIMS, { data: { fields: { subject, archive } } })
          expect(filed.status(), await filed.text()).toBe(201)
          return ((await filed.json()) as { readonly id: string }).id
        }
        await file('kept', note)
        const second = await file('cleared', note)
        const third = await file('cleared alone', alone)
        const cell = JSON.stringify({ name: 'note.pdf', content: 'JVBERi0xLjcK', key: note })
        await executeQuery(`UPDATE claims SET archive = '${cell}' WHERE subject = 'kept'`)

        // WHEN: the second claim lets the note go, and a third the note it alone names
        for (const id of [second, third]) {
          const cleared = await request.patch(`${CLAIMS}/${id}`, {
            data: { fields: { archive: null } },
          })
          expect(cleared.status(), await cleared.text()).toBe(200)
        }

        // THEN: the note the first claim names still downloads, and the other is gone
        const status = async (key: string) =>
          (await request.get(`/api/buckets/archives/files/${key}`)).status()
        expect({ named: await status(note), unnamed: await status(alone) }, engine).toEqual({
          named: 200,
          unnamed: 404,
        })
      }
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-040: a form judges the values its table receives: an answer its mapping files into a file column, on the first submission and on the edit, a default the address fills, and a step kept while the submission is being stored',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      storage,
    }) => {
      const store = await openHeldStore(storage.getEnv().STORAGE_S3_ENDPOINT!)
      try {
        for (const engine of DB_ENGINES) {
          // GIVEN: a payslip only admins read, and Nicolas's own note, heavy scan and receipt
          await startServerWithSchema(claimsDeskApp, {
            ...travelOn(engine),
            useStorage: true,
            env: { STORAGE_S3_ENDPOINT: store.url },
          })
          await createAuthenticatedAdmin({ email: 'compta@cabinet-moreau.example' })
          const payslip = await storeReceipt(request, 'paie', 'bulletin-aout.pdf')
          await signOut()
          await createAuthenticatedMember({ email: 'nicolas.petit@cabinet-moreau.example' })
          const note = await storeReceipt(request, 'justificatifs', 'note.txt')
          const heavy = await storeReceipt(request, 'justificatifs', 'scan-hotel.pdf', 4096)
          const receipt = await storeReceipt(request, 'justificatifs', 'train.pdf')

          // GIVEN (control): a claim whose mapped receipt is his own, filed and open to edits
          const submit = (answers: Readonly<Record<string, unknown>>) =>
            request.post('/api/forms/by-reference/submissions', {
              data: { subject: 'Lyon', ...answers },
            })
          const filed = await submit({ receipt_scan: receipt })
          expect(filed.status(), await filed.text()).toBe(201)
          const { editUrl } = (await filed.json()) as { readonly editUrl: string }
          const edit = (answers: Readonly<Record<string, unknown>>) =>
            request.put(
              `/api/forms/by-reference/submissions/edit/${editUrl.split('/').at(-1) ?? ''}`,
              { data: { subject: 'Lyon', receipt_scan: receipt, ...answers } }
            )
          const fromLink = (key: string) =>
            request.post(`/api/forms/from-a-link/submissions?payslip=${encodeURIComponent(key)}`, {
              data: { subject: `From a link to ${key}` },
            })

          // WHEN: the mapped answers, then the address, name the payslip, a file nothing holds,
          // a type and a size the column does not take
          const answers = {
            'submitted: payslip': await refusalOf(
              await submit({ subject: 'Nice', payslip_reference: payslip })
            ),
            'submitted: missing': await refusalOf(
              await submit({ subject: 'Nantes', payslip_reference: NONEXISTENT_KEY })
            ),
            'submitted: type': await refusalOf(
              await submit({ subject: 'Niort', receipt_scan: note })
            ),
            'submitted: size': await refusalOf(
              await submit({ subject: 'Nevers', receipt_scan: heavy })
            ),
            'edited: payslip': await refusalOf(await edit({ payslip_reference: payslip })),
            'edited: missing': await refusalOf(await edit({ payslip_reference: NONEXISTENT_KEY })),
            'address: payslip': await refusalOf(await fromLink(payslip)),
            'address: missing': await refusalOf(await fromLink(NONEXISTENT_KEY)),
          }

          // THEN: each is refused under the question she answered, a file that exists as one that
          // does not
          expect(answers, engine).toEqual({
            'submitted: payslip': refusedUnder('payslip_reference'),
            'submitted: missing': refusedUnder('payslip_reference'),
            'submitted: type': refusedUnder('receipt_scan', expect.any(String)),
            'submitted: size': refusedUnder('receipt_scan', expect.any(String)),
            'edited: payslip': refusedUnder('payslip_reference'),
            'edited: missing': refusedUnder('payslip_reference'),
            'address: payslip': refusedUnder('payslip'),
            'address: missing': refusedUnder('payslip'),
          })

          // GIVEN: a claim in two steps, its first step kept, whose photo is being stored
          const keepStep = (answer: string) =>
            request.post('/api/forms/in-two-steps/steps/payslip/keep', {
              data: { payslip: answer },
            })
          const first = await keepStep('')
          expect(first.status(), await first.text()).toBeLessThan(300)
          store.hold()
          const sending = request.post('/api/forms/in-two-steps/submissions', {
            multipart: {
              subject: 'In two steps',
              photos: {
                name: 'hotel.png',
                mimeType: 'application/pdf',
                buffer: Buffer.from('%PDF-1.7 hotel'),
              },
            },
          })
          await store.arrived()

          // WHEN: the step before it is kept again meanwhile, naming the payslip
          const kept = await keepStep(payslip)
          expect(kept.status(), await kept.text()).toBeLessThan(300)
          store.release()
          const sent = await sending

          // THEN: the claim holds the answers that were judged, or none
          expect([201, 400], await sent.text()).toContain(sent.status())
          expect(await namingKey(executeQuery, payslip), engine).toEqual([])
        }
      } finally {
        await store.close()
      }
    }
  )

  test(
    'APP-BUCKETS-ATTACHMENT-REF-041: an answer to a file question that fills no column names a file the submission sent, one it already holds, or one its sender may download from the bucket the question uploads to, and no other',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      playwright,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: accounting stored a payslip, and Nicolas a receipt and an archived note
        const { url } = await startServerWithSchema(claimsDeskApp, travelOn(engine))
        await createAuthenticatedAdmin({ email: 'compta@cabinet-moreau.example' })
        const payslip = await storeReceipt(request, 'paie', 'bulletin-aout.pdf')
        await signOut()
        await createAuthenticatedMember({ email: 'nicolas.petit@cabinet-moreau.example' })
        const receipt = await storeReceipt(request, 'justificatifs', 'train.pdf')
        const archived = await storeReceipt(request, 'archives', 'note-2025.pdf')
        const visitor = await playwright.request.newContext({ baseURL: url })
        try {
          // GIVEN (control): a visitor sends a file of her own with her question
          const own = await visitor.post('/api/forms/question/submissions', {
            multipart: {
              question: 'Is this one paid?',
              document: {
                name: 'facture.pdf',
                mimeType: 'application/pdf',
                buffer: Buffer.from('%PDF-1.7 facture'),
              },
            },
          })
          expect(own.status(), await own.text()).toBe(201)
          const { editUrl } = (await own.json()) as { readonly editUrl: string }
          const edit = (answers: Readonly<Record<string, unknown>>) =>
            visitor.put(`/api/forms/question/submissions/edit/${editUrl.split('/').at(-1) ?? ''}`, {
              data: answers,
            })

          // WHEN: she, then Nicolas, answer by naming a stored file, in each shape a name takes
          const byUrl = (key: string) => ({ url: `/api/buckets/justificatifs/files/${key}` })
          const answers = {
            'visitor: a receipt': await refusalOf(await askNaming(visitor, receipt)),
            'visitor: as an object': await refusalOf(await askNaming(visitor, { key: receipt })),
            'visitor: by address': await refusalOf(await askNaming(visitor, byUrl(receipt))),
            'visitor: missing': await refusalOf(await askNaming(visitor, NONEXISTENT_KEY)),
            'visitor: on her edit': await refusalOf(
              await edit({ question: 'And this one?', document: { key: receipt } })
            ),
            'member: a payslip': await refusalOf(await askNaming(request, { key: payslip })),
            'member: another bucket': await refusalOf(await askNaming(request, { key: archived })),
          }

          // THEN: each is refused under the question, with the one sentence
          const refusedAlike = {
            status: 400,
            fieldErrors: [{ name: 'document', message: ATTACHMENT_REFUSAL }],
          }
          expect(answers, engine).toEqual(
            Object.fromEntries(Object.keys(answers).map((name) => [name, refusedAlike]))
          )

          // WHEN (control): she edits her question alone, and Nicolas names his own receipt
          const resaved = await edit({ question: 'Is this one paid yet?' })
          const named = await askNaming(request, { key: receipt })

          // THEN (control): both are kept, her file with her edit
          expect(resaved.status(), await resaved.text()).toBe(200)
          expect(named.status(), await named.text()).toBe(201)
          const ledger =
            engine === 'postgres' ? 'system.form_submissions' : 'system_form_submissions'
          const { rows } = await executeQuery(
            `SELECT CAST(data AS TEXT) AS data FROM ${ledger} ORDER BY submitted_at`
          )
          expect(rows, engine).toHaveLength(2)
          expect(String(rows[0]?.['data'])).toContain('facture.pdf')
          expect(String(rows[1]?.['data'])).toContain(receipt)
        } finally {
          await visitor.dispose()
        }
      }
    }
  )
})
