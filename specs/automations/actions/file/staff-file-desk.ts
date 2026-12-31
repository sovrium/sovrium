/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { StorageTestHelper } from '@/specs/fixtures/storage'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * A staff office whose `file` tool names a stored file by the key its user
 * types, for the `file` operator specs of a run someone starts by hand.
 *
 * Every staff member's signed contract is attached to their record, in the
 * `contracts` bucket that the `contract` field stores into. Only an admin reads
 * the staff table. The `exports` bucket holds the weekly rota and belongs to no
 * field. One step, `desk`, is declared twice: behind a manual trigger any
 * member may start (`file-desk`), and behind a webhook nobody signs in to
 * (`file-desk-nightly`), the run nobody started.
 *
 * With `payroll`, the office also keeps payslips in a `payroll` bucket that no
 * field stores into and only an admin may download. With `archive`, it keeps
 * last year's handbook in an `archive` bucket that no field stores into, which
 * every member may download and only an admin may delete. Any member may
 * delete a file in `exports`, as the files API lets her.
 */

/** The key Hugo Benali's signed contract is stored under, in `contracts`. */
export const CONTRACT_KEY = 'contracts/hugo-benali-2026.txt'

/** A key nothing was ever stored under. */
export const MISSING_KEY = 'contracts/nobody-2026.txt'

/** The key of this week's rota, in `exports`, which no field stores into. */
export const ROTA_KEY = 'exports/rota-week-42.txt'

/** The text of Hugo's contract, which no member may read. */
export const CONTRACT_TEXT = 'Contrat de travail — Hugo Benali, salaire annuel brut 61 200 EUR'

/** The key of Hugo's October payslip, in `payroll`, which only an admin may download. */
export const PAYSLIP_KEY = 'payroll/hugo-benali-2026-10.txt'

/** The text of Hugo's payslip. */
export const PAYSLIP_TEXT = 'Bulletin de paie octobre 2026 — Hugo Benali, net à payer 3 912,40 EUR'

/** The key of last year's staff handbook, in `archive`, which only an admin may delete. */
export const HANDBOOK_KEY = 'archive/staff-handbook-2025.txt'

/** The text of last year's handbook. */
export const HANDBOOK_TEXT = 'Livret du personnel 2025 — horaires, congés, notes de frais'

/** A deploy bundle the control plane wrote into the shared store: bytes with no catalog row. */
export const BUNDLE_KEY = 'deployments/crm/r7.tar.gz'

/** The bytes of that bundle, as the control plane wrote them. */
export const BUNDLE_BYTES = 'bundle crm r7 signed by the control plane'

/** The office's buckets; `payroll` and `archive` only when asked for. */
const officeBuckets = (payroll: boolean, archive = false) => [
  { name: 'contracts' },
  { name: 'exports', permissions: { delete: 'authenticated' } },
  ...(payroll ? [{ name: 'payroll', permissions: { download: ['admin'] } }] : []),
  ...(archive ? [{ name: 'archive', permissions: { delete: ['admin'] } }] : []),
]

/**
 * Store the rota in `exports`, the handbook in `archive` and the control
 * plane's deploy bundle with no catalog row (an app built with `archive`).
 */
export const seedOfficeShelves = async (storage: StorageTestHelper): Promise<void> => {
  await storage.uploadFile(ROTA_KEY, 'Lundi: Nadia, Omar. Mardi: Inès.', 'text/plain', 'exports')
  await storage.uploadFile(HANDBOOK_KEY, HANDBOOK_TEXT, 'text/plain', 'archive')
  await storage.uploadFile(BUNDLE_KEY, BUNDLE_BYTES, 'application/gzip')
}

/**
 * The office, with `desk` as the last step of both automations. `stage`, when
 * given, runs first as a step named `stage`, so `desk` may name what it wrote.
 */
export const staffFileDeskApp = (
  desk: Readonly<Record<string, unknown>>,
  options: {
    readonly payroll?: boolean
    readonly archive?: boolean
    readonly stage?: Readonly<Record<string, unknown>>
  } = {}
): AppEncoded => {
  const steps = [
    ...(options.stage === undefined ? [] : [{ name: 'stage', ...options.stage }]),
    { name: 'desk', ...desk },
  ]
  return {
    name: 'verdier-staff',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: officeBuckets(options.payroll === true, options.archive === true),
    tables: [
      {
        id: 1,
        name: 'staff',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'contract', type: 'single-attachment', bucket: 'contracts' },
        ],
        permissions: { read: ['admin'], update: ['admin'] },
      },
    ],
    automations: [
      {
        name: 'file-desk',
        trigger: { type: 'manual', label: 'File desk', requiredRole: 'member' },
        actions: steps,
      },
      {
        name: 'file-desk-nightly',
        trigger: { type: 'webhook', method: 'POST' },
        actions: steps,
      },
    ],
  } as AppEncoded
}

/** A stored file a spec seeds: its bytes, its type and, when the default does not fit, its key. */
export interface SeededFile {
  readonly bytes: Buffer | string
  readonly mimeType: string
  readonly key?: string
}

/**
 * Store Hugo's contract in `contracts` and attach it to his record, and store
 * the rota in `exports`. `contract` and `rota` replace the default text files
 * for an operator that reads a spreadsheet, a picture or a recording.
 */
export const seedStaffFiles = async (
  storage: StorageTestHelper,
  executeQuery: ExecuteQueryFn,
  files: { readonly contract?: SeededFile; readonly rota?: SeededFile } = {}
): Promise<void> => {
  const contract = files.contract ?? { bytes: CONTRACT_TEXT, mimeType: 'text/plain' }
  const rota = files.rota ?? { bytes: 'Lundi: Nadia, Omar. Mardi: Inès.', mimeType: 'text/plain' }
  const contractKey = contract.key ?? CONTRACT_KEY
  await storage.uploadFile(contractKey, contract.bytes, contract.mimeType, 'contracts')
  await storage.uploadFile(rota.key ?? ROTA_KEY, rota.bytes, rota.mimeType, 'exports')
  await executeQuery("INSERT INTO staff (id, name, contract) VALUES (1, 'Hugo Benali', $1)", [
    contractKey,
  ])
}

/** Store Hugo's October payslip in `payroll` (an app built with `{ payroll: true }`). */
export const seedPayslip = async (storage: StorageTestHelper): Promise<void> => {
  await storage.uploadFile(PAYSLIP_KEY, PAYSLIP_TEXT, 'text/plain', 'payroll')
}

/** The fixtures a desk criterion runs on, so a @spec test and its rollup share one body. */
export type DeskFixtures = { readonly request: APIRequestContext } & Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'storage'
>

/** What the manual trigger answers its starter. */
export interface DeskAnswer {
  readonly id: string
  readonly status: string
  readonly error?: string
  readonly output?: Record<string, unknown>
}

/** Start the file desk by hand, as the signed-in person, with `data` as its input. */
export const startFileDesk = async (
  request: APIRequestContext,
  data: Readonly<Record<string, unknown>>
): Promise<DeskAnswer> => {
  const response = await request.post('/api/automations/file-desk/trigger', { data })
  expect(response.status()).toBe(200)
  return (await response.json()) as DeskAnswer
}

/** The `desk` step of a run, as the signed-in person reads the run's detail. */
export const deskStepOf = async (
  request: APIRequestContext,
  runId: string
): Promise<Record<string, unknown> | undefined> => {
  const response = await request.get(`/api/automations/runs/${runId}`)
  expect(response.status()).toBe(200)
  const detail = (await response.json()) as { steps: Array<Record<string, unknown>> }
  return detail.steps.find((step) => step['name'] === 'desk')
}

/** What a starter can tell two answers apart by: status, error and output. */
export const seenOf = (answer: DeskAnswer) => ({
  status: answer.status,
  error: answer.error,
  output: answer.output,
})

/** The refusal an answer carries: the failed step's error, or the error its output reports. */
export const refusalOf = (answer: DeskAnswer): unknown => answer.error ?? answer.output?.['error']

// ---------------------------------------------------------------------------
// the self-service desk: a member reaches her own record's file through it
// ---------------------------------------------------------------------------

/** The key Nadia's own signed contract is stored under, in `contracts`. */
export const NADIA_CONTRACT_KEY = 'contracts/nadia-roux-2026.txt'

/** A staff record read by `id`, as the first step of a self-service run. */
const readStaff = {
  name: 'read',
  type: 'record',
  operator: 'read',
  props: { table: 'staff', id: '{{trigger.data.staff}}' },
}

/** A download of `key`, as the second step of a self-service run. */
const downloadKey = (key: string) => ({
  name: 'desk',
  type: 'file',
  operator: 'download',
  props: { key },
})

/**
 * The staff office opened to its members: each member reads only the staff
 * record she owns (`owner_id`), and its `contract` is stored in `contracts`;
 * only an admin changes a staff record. `my-contract` reads the record its
 * user names, then downloads that record's contract by the key the read handed
 * the run. `file-desk` reads the record too, then downloads the key its user
 * types; `file-desk-nightly` is the same two steps behind a webhook nobody
 * signs in to. `desk`, when given, replaces the download with another step on
 * that key, and `archive` adds the `archive` bucket.
 */
export const selfServiceDeskApp = (
  options: {
    readonly desk?: (key: string) => Readonly<Record<string, unknown>>
    readonly archive?: boolean
  } = {}
): AppEncoded => {
  const ownerIsCaller = { field: 'owner_id', operator: 'eq', value: '$currentUser.id' }
  const desk = (key: string) =>
    options.desk === undefined ? downloadKey(key) : { name: 'desk', ...options.desk(key) }
  return {
    name: 'verdier-staff',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: officeBuckets(false, options.archive === true),
    tables: [
      {
        id: 1,
        name: 'staff',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'owner_id', type: 'single-line-text' },
          { id: 3, name: 'contract', type: 'single-attachment', bucket: 'contracts' },
        ],
        permissions: { read: 'authenticated', update: ['admin'] },
        rowLevelPermissions: { read: { when: ownerIsCaller } },
      },
    ],
    automations: [
      {
        name: 'my-contract',
        trigger: { type: 'manual', label: 'My contract', requiredRole: 'member' },
        actions: [readStaff, desk('{{steps.read.record.contract.key}}')],
      },
      {
        name: 'file-desk',
        trigger: { type: 'manual', label: 'File desk', requiredRole: 'member' },
        actions: [readStaff, desk('{{trigger.data.key}}')],
      },
      {
        name: 'file-desk-nightly',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [readStaff, desk('{{trigger.data.key}}')],
      },
    ],
  } as unknown as AppEncoded
}

/** Store both contracts and the two staff records: Hugo's is id 1, Nadia's id 2. */
export const seedSelfServiceContracts = async (
  storage: StorageTestHelper,
  executeQuery: ExecuteQueryFn,
  owners: { readonly hugo: string; readonly nadia: string }
): Promise<void> => {
  await storage.uploadFile(CONTRACT_KEY, CONTRACT_TEXT, 'text/plain', 'contracts')
  await storage.uploadFile(
    NADIA_CONTRACT_KEY,
    'Contrat de travail — Nadia Roux, salaire annuel brut 44 800 EUR',
    'text/plain',
    'contracts'
  )
  await executeQuery(
    `INSERT INTO staff (id, name, owner_id, contract) VALUES
      (1, 'Hugo Benali', $1, $2),
      (2, 'Nadia Roux', $3, $4)`,
    [owners.hugo, CONTRACT_KEY, owners.nadia, NADIA_CONTRACT_KEY]
  )
}

/** Start one of the self-service automations by hand, as the signed-in person. */
export const startSelfService = async (
  request: APIRequestContext,
  automation: 'my-contract' | 'file-desk',
  data: Readonly<Record<string, unknown>>
): Promise<DeskAnswer> => {
  const response = await request.post(`/api/automations/${automation}/trigger`, { data })
  expect(response.status()).toBe(200)
  return (await response.json()) as DeskAnswer
}
