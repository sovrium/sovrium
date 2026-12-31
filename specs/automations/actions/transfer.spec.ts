/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type AddressInfo, type Socket } from 'node:net'
import { test, expect } from '@/specs/fixtures'
import { findRunSteps, getLatestRunByName } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import {
  REFUSED_ON_MAIL,
  callsOnHook,
  callsOnMail,
  scriptBothWays,
  scriptRelayEnv,
  scriptRelayEnvKey,
} from '@/specs/helpers/script-on-received-mail'
import type { FtpDouble } from '@/specs/fixtures/ftp-double'
import type { SftpDouble, SftpDoubleOptions } from '@/specs/fixtures/sftp-double'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the `transfer` operators: files over SFTP and FTPS
 *
 * User Story: US-AUTOMATIONS-ACTIONS-TRANSFER
 * Source: src/domain/models/app/automations/actions/transfer/
 *         src/domain/models/app/connections/file-transfer.ts
 *
 * A furniture maker exchanges files with its carrier, which only offers an
 * SFTP server, and with its accountant, who offers FTP over TLS. The servers
 * are the harness doubles (`sftpDouble`, `ftpDouble`), each started per test
 * with a fresh host key or certificate; their recordings say what reached
 * them, which is how every "nothing was sent" assertion is positive.
 *
 * It stays on spawned servers: the credentials, the size bound and the private-network lift are
 * environment variables the server reads at boot, and two criteria are boot refusals.
 */

const SFTP_ACCOUNT = 'acme-orders'
const SFTP_PASSWORD = 'Carrier-Sftp-9f3Kq2Lw'
const FTP_PASSWORD = 'Cabinet-Ftp-7Qx2Rz8v'

/** What `file/generateCsv` writes for the two orders: no newline after the last row. */
const ORDERS_CSV =
  'reference,customer,amount\nCMD-4411,Scierie du Hainaut,1250.50\nCMD-4412,Quincaillerie Morel,89.90'
const DELIVERY_CSV = 'reference,status\nCMD-4411,delivered\nCMD-4412,in transit\n'

/** The two servers' connections, written against the doubles of this test. */
const connections = (sftp: SftpDouble, ftp?: FtpDouble, ftpProps: Record<string, unknown> = {}) => [
  {
    name: 'carrier-sftp',
    type: 'sftp' as const,
    props: {
      host: sftp.host,
      port: sftp.port,
      username: SFTP_ACCOUNT,
      privateKey: '$env.CARRIER_SFTP_KEY',
      hostKeyFingerprint: sftp.hostKeyFingerprint,
      baseDirectory: '/carrier',
    },
  },
  {
    name: 'carrier-sftp-password',
    type: 'sftp' as const,
    props: {
      host: sftp.host,
      port: sftp.port,
      username: SFTP_ACCOUNT,
      password: '$env.CARRIER_SFTP_PASSWORD',
      hostKeyFingerprint: sftp.hostKeyFingerprint,
      baseDirectory: '/carrier',
    },
  },
  ...(ftp === undefined
    ? []
    : [
        {
          name: 'accountant-ftps',
          type: 'ftp' as const,
          props: {
            host: ftp.host,
            port: ftp.port,
            username: 'transfer',
            password: '$env.ACCOUNTANT_FTP_PASSWORD',
            ca: '$env.ACCOUNTANT_FTP_CA',
            baseDirectory: '/',
            ...ftpProps,
          },
        },
      ]),
]

const manual = { type: 'manual' as const, requiredRole: 'admin' }

/** The variables the validate-only configs name, declared so the only refusal is the one under test. */
const VALIDATE_ENV = [
  { key: 'P', secret: true },
  { key: 'CARRIER_SFTP_PASSWORD', secret: true },
]

/** One step of the transfer family, named `step`. */
const transfer = (
  operator: string,
  props: Record<string, unknown>,
  extra: Record<string, unknown> = {}
) => ({
  name: 'step',
  type: 'transfer' as const,
  operator,
  props,
  ...extra,
})

/** The furniture maker's automations; each one is started by hand with its data. */
const automations = [
  {
    name: 'drop-orders',
    trigger: manual,
    actions: [
      {
        name: 'ordersCsv',
        type: 'file' as const,
        operator: 'generateCsv' as const,
        props: {
          data: '{{trigger.data.orders}}',
          filename: 'orders.csv',
          columns: [
            { key: 'reference', header: 'reference' },
            { key: 'customer', header: 'customer' },
            { key: 'amount', header: 'amount' },
          ],
        },
      },
      transfer('upload', {
        connection: 'carrier-sftp',
        input: { step: 'ordersCsv' },
        path: 'outbox/{{trigger.data.name}}',
      }),
    ],
  },
  {
    name: 'write-text',
    trigger: manual,
    actions: [
      transfer('upload', {
        connection: 'carrier-sftp',
        content: '{{trigger.data.content}}',
        path: '{{trigger.data.path}}',
      }),
    ],
  },
  {
    name: 'write-ftp-text',
    trigger: manual,
    actions: [
      transfer('upload', {
        connection: 'accountant-ftps',
        content: '{{trigger.data.content}}',
        path: '{{trigger.data.path}}',
      }),
    ],
  },
  {
    name: 'write-text-replace',
    trigger: manual,
    actions: [
      transfer('upload', {
        connection: 'carrier-sftp',
        content: '{{trigger.data.content}}',
        path: '{{trigger.data.path}}',
        ifExists: 'replace',
      }),
    ],
  },
  {
    name: 'write-text-by-password',
    trigger: manual,
    actions: [
      transfer('upload', {
        connection: 'carrier-sftp-password',
        content: 'signed in by password',
        path: 'outbox/password.txt',
      }),
    ],
  },
  {
    name: 'import-deliveries',
    trigger: manual,
    actions: [
      transfer(
        'download',
        { connection: 'carrier-sftp', path: '{{trigger.data.path}}' },
        {
          retry: { maxAttempts: 2 },
        }
      ),
      {
        name: 'rows',
        type: 'file' as const,
        operator: 'parseCsv' as const,
        props: { key: '{{step.key}}' },
      },
      {
        name: 'file',
        type: 'loop' as const,
        operator: 'each' as const,
        props: {
          items: '{{rows.data}}',
          actions: [
            {
              name: 'fileDelivery',
              type: 'record' as const,
              operator: 'create' as const,
              props: {
                table: 'Delivery Reports',
                data: { reference: '{{loop.item.reference}}', status: '{{loop.item.status}}' },
              },
            },
          ],
        },
      },
    ],
  },
  {
    name: 'list-replies',
    trigger: manual,
    actions: [
      transfer('list', {
        connection: 'carrier-sftp',
        path: 'replies',
        pattern: '{{trigger.data.pattern}}',
        maxEntries: 2,
      }),
    ],
  },
  {
    name: 'archive-reply',
    trigger: manual,
    actions: [
      transfer('rename', {
        connection: 'carrier-sftp',
        from: 'replies/{{trigger.data.name}}',
        to: 'archive/{{trigger.data.name}}',
      }),
      {
        name: 'clean',
        type: 'transfer' as const,
        operator: 'delete',
        props: { connection: 'carrier-sftp', path: 'replies/{{trigger.data.stale}}' },
      },
    ],
  },
  {
    name: 'archive-statement',
    trigger: manual,
    actions: [
      transfer('rename', {
        connection: 'accountant-ftps',
        from: 'statements/{{trigger.data.name}}',
        to: 'archive/{{trigger.data.name}}',
      }),
    ],
  },
  {
    name: 'quick-list',
    trigger: manual,
    actions: [transfer('list', { connection: 'carrier-sftp', timeout: 2000 })],
  },
  {
    name: 'confidential-drop',
    confidential: true,
    trigger: manual,
    actions: [
      transfer('upload', {
        connection: 'carrier-sftp',
        content: 'Payroll for Claire Duval: 3,412.00',
        path: 'outbox/payroll-claire-duval.txt',
      }),
    ],
  },
]

/** The automations that reach the accountant's FTP server, left out of a desk without one. */
const FTP_AUTOMATIONS: ReadonlySet<string> = new Set(['write-ftp-text', 'archive-statement'])

/** The furniture maker's app: one table with an awkward name the import writes into. */
const furnitureApp = (sftp: SftpDouble, ftp?: FtpDouble, ftpProps?: Record<string, unknown>) => ({
  name: 'atelier-lefort',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'Delivery Reports',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
    },
  ],
  env: [
    { key: 'CARRIER_SFTP_KEY', secret: true },
    { key: 'CARRIER_SFTP_PASSWORD', secret: true },
    ...(ftp === undefined
      ? []
      : [
          { key: 'ACCOUNTANT_FTP_PASSWORD', secret: true },
          { key: 'ACCOUNTANT_FTP_CA', required: false },
        ]),
  ],
  connections: connections(sftp, ftp, ftpProps),
  automations:
    ftp === undefined
      ? automations.filter((automation) => !FTP_AUTOMATIONS.has(automation.name))
      : automations,
})

/** The environment a desk boots with: credentials only here, never in the config. */
const deskEnv = (sftp: SftpDouble, ftp?: FtpDouble): Record<string, string> => ({
  CARRIER_SFTP_KEY: sftp.clientKey.privateKey,
  CARRIER_SFTP_PASSWORD: SFTP_PASSWORD,
  ...(ftp === undefined
    ? {}
    : { ACCOUNTANT_FTP_PASSWORD: FTP_PASSWORD, ACCOUNTANT_FTP_CA: ftp.certificatePem }),
})

interface Desk {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly sftp: SftpDouble
  readonly ftp?: FtpDouble
}

/** Start one automation by hand and answer its run, once it has ended, with its steps. */
async function runAutomation(
  desk: Pick<Desk, 'request' | 'executeQuery'> & Partial<Desk>,
  automation: string,
  data: Record<string, unknown>
) {
  const started = await desk.request.post(`/api/automations/${automation}/trigger`, { data })
  expect([200, 202], automation).toContain(started.status())
  let run = await getLatestRunByName(desk.executeQuery, automation)
  await expect
    .poll(
      async () => {
        run = await getLatestRunByName(desk.executeQuery, automation)
        return run.status
      },
      { timeout: 30_000 }
    )
    .toMatch(/^(completed|failed|exhausted)$/)
  const steps = await findRunSteps(desk.executeQuery, run.id)
  const failed = steps.find((step) => step.status === 'failed')
  return {
    run,
    steps,
    step: steps.find((s) => s.actionName === 'step'),
    error: String(failed?.error ?? ''),
  }
}

/** The SFTP double with the furniture maker's account, its key and password accepted. */
const sftpAccount = (files: Record<string, string> = {}) => ({
  accounts: [{ username: SFTP_ACCOUNT, password: SFTP_PASSWORD, publicKey: true, files }],
})

/** The FTP double with the accountant's account, its password the one the desk holds. */
const ftpAccount = (tls: 'required' | 'off') => ({
  tls,
  accounts: [{ username: 'transfer', password: FTP_PASSWORD }],
})

/** Boot the desk and sign the admin in. */
async function openDesk(
  fixtures: {
    readonly startServerWithSchema: (app: never, options?: never) => Promise<unknown>
    readonly createAuthenticatedAdmin: (data: { email: string }) => Promise<unknown>
  },
  sftp: SftpDouble,
  ftp?: FtpDouble,
  options: {
    readonly env?: Record<string, string>
    readonly freshDatabase?: boolean
  } = {}
) {
  // The partners' servers already hold the directories the desk writes into.
  sftp.tree(SFTP_ACCOUNT).mkdirp('/carrier/outbox')
  ftp?.tree('transfer').mkdirp('/statements')
  await fixtures.startServerWithSchema(
    furnitureApp(sftp, ftp) as never,
    {
      env: { ...deskEnv(sftp, ftp), ...options.env },
      ...(options.freshDatabase === true ? { freshDatabase: true } : {}),
    } as never
  )
  await fixtures.createAuthenticatedAdmin({ email: 'paul@atelier-lefort.example' })
}

// ─── Criterion bodies, shared by the @spec tests and the regression ─────────

async function expectUploadByTemporaryName(desk: Desk) {
  // WHEN: the day's orders are generated and dropped on the carrier's server
  const { run, step } = await runAutomation(desk, 'drop-orders', {
    name: 'orders-2026-11-11.csv',
    orders: [
      { reference: 'CMD-4411', customer: 'Scierie du Hainaut', amount: '1250.50' },
      { reference: 'CMD-4412', customer: 'Quincaillerie Morel', amount: '89.90' },
    ],
  })

  // THEN: the run completed and the file is on the server, under the base directory, byte for byte
  expect(run.status).toBe('completed')
  const written = desk.sftp.readText(SFTP_ACCOUNT, '/carrier/outbox/orders-2026-11-11.csv')
  expect(written).toBe(ORDERS_CSV)

  // AND: it was written under a temporary name in the same directory, then renamed
  const ops = desk.sftp.operations(SFTP_ACCOUNT)
  const upload = ops.find((op) => op.op === 'upload')
  expect(upload?.path).toMatch(
    /^\/carrier\/outbox\/orders-2026-11-11\.csv\.sovrium-[0-9a-f]{16}\.part$/
  )
  const rename = ops.find((op) => op.op === 'rename')
  expect(rename).toMatchObject({
    path: upload?.path,
    targetPath: '/carrier/outbox/orders-2026-11-11.csv',
    result: 'ok',
  })
  expect(desk.sftp.list(SFTP_ACCOUNT, '/carrier/outbox').map((entry) => entry.name)).toEqual([
    'orders-2026-11-11.csv',
  ])

  // AND: the step's output names the remote path and the size
  expect(step?.output).toMatchObject({
    path: 'outbox/orders-2026-11-11.csv',
    size: Buffer.byteLength(ORDERS_CSV),
  })
}

async function expectDownloadBecomesRecords(desk: Desk) {
  // GIVEN: the carrier left a delivery report on its server
  desk.sftp.seed(SFTP_ACCOUNT, { '/carrier/replies/deliveries-2026-11-11.csv': DELIVERY_CSV })

  // WHEN: the report is downloaded, parsed and filed
  const { run, step } = await runAutomation(desk, 'import-deliveries', {
    path: 'replies/deliveries-2026-11-11.csv',
  })

  // THEN: the file is in the app's storage, as a file a later step read
  expect(run.status).toBe('completed')
  expect(step?.output).toMatchObject({
    filename: 'deliveries-2026-11-11.csv',
    size: Buffer.byteLength(DELIVERY_CSV),
  })

  // AND: its rows became records of the table with a space and capitals in its name
  const rows = await desk.executeQuery(
    'SELECT reference, status FROM "delivery_reports" ORDER BY reference'
  )
  expect(rows.rows).toEqual([
    { reference: 'CMD-4411', status: 'delivered' },
    { reference: 'CMD-4412', status: 'in transit' },
  ])
}

async function expectListingFilteredSortedAndCut(desk: Desk) {
  // GIVEN: three CSV replies and a PDF in the replies directory
  desk.sftp.seed(SFTP_ACCOUNT, {
    '/carrier/replies/c-report.csv': 'c',
    '/carrier/replies/a-report.csv': 'aaa',
    '/carrier/replies/b-report.csv': 'bb',
    '/carrier/replies/notice.pdf': '%PDF-1.4',
  })

  // WHEN: the CSV replies are listed, two at most
  const { run, step } = await runAutomation(desk, 'list-replies', { pattern: '*.csv' })

  // THEN: the first two by name, each with its name, path, kind, size and date
  expect(run.status).toBe('completed')
  const output = step?.output as {
    readonly entries: readonly Record<string, unknown>[]
    readonly truncated: boolean
  }
  expect(output.entries.map((entry) => entry.name)).toEqual(['a-report.csv', 'b-report.csv'])
  expect(output.entries[0]).toMatchObject({ path: 'replies/a-report.csv', type: 'file', size: 3 })
  expect(String(output.entries[0]?.modifiedAt)).toMatch(/^\d{4}-\d{2}-\d{2}T/)

  // AND: the cut is said, and the PDF was filtered out
  expect(output.truncated).toBe(true)
  expect(JSON.stringify(output.entries)).not.toContain('notice.pdf')
}

async function expectRenameAndDelete(desk: Desk) {
  // GIVEN: a processed reply and a stale one
  desk.sftp.seed(SFTP_ACCOUNT, {
    '/carrier/replies/done.csv': 'reference\nCMD-4411\n',
    '/carrier/replies/stale.csv': 'old',
    '/carrier/archive/.keep': '',
  })

  // WHEN: the processed reply is archived and the stale one removed
  const opsBefore = desk.sftp.operations(SFTP_ACCOUNT).length
  const { run } = await runAutomation(desk, 'archive-reply', {
    name: 'done.csv',
    stale: 'stale.csv',
  })

  // THEN: the reply moved, the stale file is gone
  expect(run.status).toBe('completed')
  expect(desk.sftp.readText(SFTP_ACCOUNT, '/carrier/archive/done.csv')).toBe(
    'reference\nCMD-4411\n'
  )
  expect(desk.sftp.readFile(SFTP_ACCOUNT, '/carrier/replies/done.csv')).toBeUndefined()
  expect(desk.sftp.readFile(SFTP_ACCOUNT, '/carrier/replies/stale.csv')).toBeUndefined()

  // AND: each was one request to the server
  const ops = desk.sftp
    .operations(SFTP_ACCOUNT)
    .slice(opsBefore)
    .map((op) => `${op.op}:${op.result}`)
  expect(ops.filter((op) => op.startsWith('rename'))).toEqual(['rename:ok'])
  expect(ops.filter((op) => op.startsWith('remove'))).toEqual(['remove:ok'])
}

async function expectKeyAndPasswordSignIn(desk: Desk) {
  // WHEN: one upload signs in with the key, another with the password
  const byKey = await runAutomation(desk, 'write-text', {
    content: 'signed in by key',
    path: 'outbox/key.txt',
  })
  const byPassword = await runAutomation(desk, 'write-text-by-password', {})

  // THEN: both completed, each session signed in by its own method
  expect(byKey.run.status).toBe('completed')
  expect(byPassword.run.status).toBe('completed')
  const methods = desk.sftp.sessions
    .filter((session) => session.account === SFTP_ACCOUNT)
    .map((session) => session.authMethod)
  expect(methods).toContain('publickey')
  expect(methods).toContain('password')
  expect(desk.sftp.readText(SFTP_ACCOUNT, '/carrier/outbox/password.txt')).toBe(
    'signed in by password'
  )
}

async function expectHostKeyMismatchStopsBeforeSignIn(desk: Desk) {
  // GIVEN: the next connection is served with another host key
  const sessionsBefore = desk.sftp.sessions.length
  desk.sftp.failNext('wrong-host-key')

  // WHEN: an upload runs
  const { run, error } = await runAutomation(desk, 'write-text', {
    content: 'should never arrive',
    path: 'outbox/never.txt',
  })

  // THEN: the step failed saying the host key did not match
  expect(run.status).toBe('failed')
  expect(error.toLowerCase()).toContain('host key')

  // AND: no sign-in attempt reached the server, and no file was written
  const newSessions = desk.sftp.sessions.slice(sessionsBefore)
  expect(newSessions.flatMap((session) => session.authAttempts)).toEqual([])
  expect(desk.sftp.readFile(SFTP_ACCOUNT, '/carrier/outbox/never.txt')).toBeUndefined()

  // AND: the next upload, served the right key, goes through (control)
  const control = await runAutomation(desk, 'write-text', {
    content: 'arrives',
    path: 'outbox/arrives.txt',
  })
  expect(control.run.status).toBe('completed')
}

async function expectFtpsUploadUnderTls(desk: Desk & { readonly ftp: FtpDouble }) {
  // WHEN: a statement is uploaded to the accountant over FTP
  const { run } = await runAutomation(desk, 'write-ftp-text', {
    content: 'Relevé de novembre',
    path: 'statements/2026-11.txt',
  })

  // THEN: it arrived, the control and the data connection under TLS
  expect(run.status).toBe('completed')
  expect(desk.ftp.readText('transfer', '/statements/2026-11.txt')).toBe('Relevé de novembre')
  const upload = desk.ftp.operations().find((op) => op.op === 'upload')
  expect(upload).toMatchObject({ result: 'ok', dataSecure: true })
  expect(desk.ftp.sessions.every((session) => session.secure)).toBe(true)
}

async function expectValidateRefusesSftpConnection() {
  // GIVEN: a carrier connection missing its fingerprint, and one with a literal password
  const base = {
    host: 'sftp.carrier.example',
    username: SFTP_ACCOUNT,
    baseDirectory: '/carrier',
  }
  const noFingerprint = await createTempConfigFile(
    JSON.stringify({
      name: 'atelier-lefort',
      env: VALIDATE_ENV,
      connections: [{ name: 'carrier-sftp', type: 'sftp', props: { ...base, password: '$env.P' } }],
    }),
    'json'
  )
  const literalPassword = await createTempConfigFile(
    JSON.stringify({
      name: 'atelier-lefort',
      env: VALIDATE_ENV,
      connections: [
        {
          name: 'carrier-sftp',
          type: 'sftp',
          props: {
            ...base,
            password: SFTP_PASSWORD,
            hostKeyFingerprint: 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk',
          },
        },
      ],
    }),
    'json'
  )
  try {
    // WHEN: each config is validated
    const missing = await captureCliCommand('validate', [noFingerprint])
    const literal = await captureCliCommand('validate', [literalPassword])

    // THEN: both are refused, naming the connection and the property
    expect(missing.exitCode).not.toBe(0)
    expect(`${missing.stdout}${missing.stderr}`).toContain('hostKeyFingerprint')
    expect(`${missing.stdout}${missing.stderr}`).toContain('carrier-sftp')
    expect(literal.exitCode).not.toBe(0)
    expect(`${literal.stdout}${literal.stderr}`).toContain('password')
    expect(`${literal.stdout}${literal.stderr}`).toContain('carrier-sftp')

    // AND: the refusal never repeats the literal password
    expect(`${literal.stdout}${literal.stderr}`).not.toContain(SFTP_PASSWORD)
  } finally {
    await cleanupTempConfigFile(noFingerprint)
    await cleanupTempConfigFile(literalPassword)
  }
}

async function expectValidateRefusesRemoteClearFtp() {
  // GIVEN: a config naming a remote clear-text FTP server
  const remote = await createTempConfigFile(
    JSON.stringify({
      name: 'atelier-lefort',
      env: VALIDATE_ENV,
      connections: [
        {
          name: 'old-ftp',
          type: 'ftp',
          props: {
            host: 'ftp.cabinet-morel.example',
            username: 'acme',
            password: '$env.P',
            tls: 'off',
          },
        },
      ],
    }),
    'json'
  )
  try {
    // WHEN: it is validated
    const refused = await captureCliCommand('validate', [remote])

    // THEN: it is refused naming the connection and tls
    expect(refused.exitCode).not.toBe(0)
    expect(`${refused.stdout}${refused.stderr}`).toContain('old-ftp')
    expect(`${refused.stdout}${refused.stderr}`).toContain('tls')
  } finally {
    await cleanupTempConfigFile(remote)
  }
}

async function expectNoLoginWithoutTls(desk: Desk & { readonly ftp: FtpDouble }) {
  // WHEN: an upload runs against a server on this machine that offers no TLS
  const { run } = await runAutomation(desk, 'write-ftp-text', {
    content: 'never in clear',
    path: 'statements/clear.txt',
  })

  // THEN: the step failed, and no login reached the server
  expect(run.status).toBe('failed')
  expect(desk.ftp.operations().filter((op) => op.op === 'login')).toEqual([])
  expect(desk.ftp.readFile('transfer', '/statements/clear.txt')).toBeUndefined()
}

async function expectStallFailsAtDeadline(desk: Desk) {
  // GIVEN: the next listing is never answered
  desk.sftp.failNext('stall', { op: 'list' })

  // WHEN: a listing with a 2-second deadline runs
  const startedAt = Date.now()
  const { run, error } = await runAutomation(desk, 'quick-list', {})
  const elapsed = Date.now() - startedAt

  // THEN: the step failed at its deadline, not later
  expect(run.status).toBe('failed')
  expect(error.toLowerCase()).toMatch(/timed out|deadline|timeout/)
  expect(elapsed).toBeLessThan(15_000)
  expect(desk.sftp.operations(SFTP_ACCOUNT).some((op) => op.result === 'stalled')).toBe(true)
}

async function expectDroppedUploadNotRetried(desk: Desk) {
  // GIVEN: a server that cuts the next upload after 16 bytes
  const uploadsBefore = desk.sftp.operations(SFTP_ACCOUNT).filter((op) => op.op === 'upload')
  desk.sftp.failNext('drop-mid-transfer', { op: 'upload', afterBytes: 16 })

  // WHEN: an upload runs
  const { run } = await runAutomation(desk, 'write-text-replace', {
    content: 'x'.repeat(4096),
    path: 'outbox/big.txt',
  })

  // THEN: the step failed, after one attempt only
  expect(run.status).toBe('failed')
  const uploads = desk.sftp.operations(SFTP_ACCOUNT).filter((op) => op.op === 'upload')
  expect(uploads).toHaveLength(uploadsBefore.length + 1)

  // AND: the final name holds nothing
  expect(desk.sftp.readFile(SFTP_ACCOUNT, '/carrier/outbox/big.txt')).toBeUndefined()
}

async function expectDroppedDownloadRetried(desk: Desk) {
  // GIVEN: a delivery report, and a server that cuts the next download after 10 bytes
  desk.sftp.seed(SFTP_ACCOUNT, { '/carrier/replies/d.csv': DELIVERY_CSV })
  const downloadsBefore = desk.sftp.operations(SFTP_ACCOUNT).filter((op) => op.op === 'download')
  const rowsBefore = await desk.executeQuery('SELECT count(*)::int AS n FROM "delivery_reports"')
  desk.sftp.failNext('drop-mid-transfer', { op: 'download', afterBytes: 10 })

  // WHEN: the report is imported
  const { run, step } = await runAutomation(desk, 'import-deliveries', { path: 'replies/d.csv' })

  // THEN: two downloads reached the server, the second completed
  expect(run.status).toBe('completed')
  const downloads = desk.sftp
    .operations(SFTP_ACCOUNT)
    .filter((op) => op.op === 'download')
    .slice(downloadsBefore.length)
  expect(downloads.map((op) => op.result)).toEqual(['dropped', 'ok'])

  // AND: the stored file is the whole file, and the rows were filed once
  expect(step?.output).toMatchObject({ size: Buffer.byteLength(DELIVERY_CSV) })
  const count = await desk.executeQuery('SELECT count(*)::int AS n FROM "delivery_reports"')
  expect(count.rows[0]?.n).toBe(Number(rowsBefore.rows[0]?.n ?? 0) + 2)
}

async function expectEscapingPathsRefused(desk: Desk) {
  // GIVEN: the sessions the server saw so far
  const sessionsBefore = desk.sftp.sessions.length

  // WHEN: three uploads name paths that leave the base directory or hold a control character
  for (const path of ['../etc/passwd', '/etc/passwd', 'outbox/report\u0007.csv']) {
    const { run } = await runAutomation(desk, 'write-text', { content: 'escape', path })
    // THEN: each step failed
    expect(run.status, path).toBe('failed')
  }

  // AND: none of them opened a connection to the server
  expect(desk.sftp.sessions).toHaveLength(sessionsBefore)

  // WHEN: a name with spaces and accents is uploaded
  const { run } = await runAutomation(desk, 'write-text', {
    content: 'août',
    path: "outbox/Relevé d'août 2026.csv",
  })

  // THEN: it is written under the base directory, named as given
  expect(run.status).toBe('completed')
  expect(desk.sftp.readText(SFTP_ACCOUNT, "/carrier/outbox/Relevé d'août 2026.csv")).toBe('août')
}

async function expectExistingNameKept(desk: Desk) {
  // GIVEN: yesterday's orders already on the server
  desk.sftp.seed(SFTP_ACCOUNT, { '/carrier/outbox/orders.csv': 'yesterday' })

  // WHEN: an upload with the default policy writes the same name
  const kept = await runAutomation(desk, 'write-text', {
    content: 'today',
    path: 'outbox/orders.csv',
  })

  // THEN: it failed, and the server's file is untouched
  expect(kept.run.status).toBe('failed')
  expect(desk.sftp.readText(SFTP_ACCOUNT, '/carrier/outbox/orders.csv')).toBe('yesterday')

  // WHEN: the replacing upload writes it
  const replaced = await runAutomation(desk, 'write-text-replace', {
    content: 'today',
    path: 'outbox/orders.csv',
  })

  // THEN: the file holds today's orders
  expect(replaced.run.status).toBe('completed')
  expect(desk.sftp.readText(SFTP_ACCOUNT, '/carrier/outbox/orders.csv')).toBe('today')
}

async function expectPublicWebhookPathRefused() {
  // GIVEN: two automations reading their path from a public webhook's body
  const connection = {
    name: 'carrier-sftp',
    type: 'sftp',
    props: {
      host: 'sftp.carrier.example',
      username: SFTP_ACCOUNT,
      password: '$env.CARRIER_SFTP_PASSWORD',
      hostKeyFingerprint: 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk',
    },
  }
  const step = {
    name: 'fetchAny',
    type: 'transfer',
    operator: 'download',
    props: { connection: 'carrier-sftp', path: '{{trigger.data.body.path}}' },
  }
  const single = await createTempConfigFile(
    JSON.stringify({
      name: 'atelier-lefort',
      env: VALIDATE_ENV,
      connections: [connection],
      automations: [
        { name: 'fetch-any', trigger: { type: 'webhook', method: 'POST' }, actions: [step] },
      ],
    }),
    'json'
  )
  const listed = await createTempConfigFile(
    JSON.stringify({
      name: 'atelier-lefort',
      env: VALIDATE_ENV,
      connections: [connection],
      automations: [
        {
          name: 'fetch-any',
          triggers: [
            { type: 'manual', requiredRole: 'admin' },
            { type: 'webhook', method: 'POST' },
          ],
          actions: [step],
        },
      ],
    }),
    'json'
  )
  try {
    // WHEN: both are validated
    for (const config of [single, listed]) {
      const result = await captureCliCommand('validate', [config])

      // THEN: each is refused naming the automation, the step and the path
      expect(result.exitCode).not.toBe(0)
      const said = `${result.stdout}${result.stderr}`
      expect(said).toContain('fetch-any')
      expect(said).toContain('fetchAny')
      expect(said).toContain('path')
    }
  } finally {
    await cleanupTempConfigFile(single)
    await cleanupTempConfigFile(listed)
  }
}

/** A download of the carrier's reply at `path`, named `fetchReply`. */
const fetchReply = (path: string) => ({
  name: 'fetchReply',
  type: 'transfer',
  operator: 'download',
  props: { connection: 'carrier-sftp', path },
})

/**
 * A path on the carrier's server is chosen by the config or by a caller the
 * team trusts. An automation a stranger may start, directly or through
 * another automation, names its paths literally; an earlier step is no way
 * around it, since its output may carry the stranger's value.
 */
async function expectOpenAutomationPathsLiteral() {
  // GIVEN: the carrier's connection, and a download step reading one path or another
  const connection = {
    name: 'carrier-sftp',
    type: 'sftp',
    props: {
      host: 'sftp.carrier.example',
      username: SFTP_ACCOUNT,
      password: '$env.CARRIER_SFTP_PASSWORD',
      hostKeyFingerprint: 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk',
    },
  }
  const appWith = (automations: ReadonlyArray<Record<string, unknown>>) =>
    JSON.stringify({
      name: 'atelier-lefort',
      env: [...VALIDATE_ENV, { key: 'CARRIER_REPLY_TOKEN', secret: true }],
      connections: [connection],
      automations,
    })
  const signedByCarrier = await createTempConfigFile(
    appWith([
      {
        name: 'fetch-reply',
        trigger: {
          type: 'webhook',
          method: 'POST',
          auth: { type: 'bearer', token: '$env.CARRIER_REPLY_TOKEN' },
        },
        actions: [fetchReply('outbox/{{trigger.data.body.file}}')],
      },
    ]),
    'json'
  )
  const literalFromOpen = await createTempConfigFile(
    appWith([
      {
        name: 'fetch-reply',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [fetchReply('outbox/latest.csv')],
      },
    ]),
    'json'
  )
  const throughACall = await createTempConfigFile(
    appWith([
      {
        name: 'ask-for-reply',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'handOver',
            type: 'automation',
            operator: 'call',
            props: {
              name: 'fetch-reply',
              mode: 'sync',
              inputData: { file: '{{trigger.data.body.file}}' },
            },
          },
        ],
      },
      {
        name: 'fetch-reply',
        trigger: { type: 'automation-call' },
        actions: [fetchReply('outbox/{{trigger.data.file}}')],
      },
    ]),
    'json'
  )
  const throughAStep = await createTempConfigFile(
    appWith([
      {
        name: 'fetch-reply',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'pick',
            type: 'data',
            operator: 'set',
            props: { fields: { file: '{{trigger.data.body.file}}' } },
          },
          fetchReply('outbox/{{steps.pick.result.file}}'),
        ],
      },
    ]),
    'json'
  )
  try {
    // WHEN: a path signed by the carrier's token, and a literal path of an open webhook, are validated
    for (const config of [signedByCarrier, literalFromOpen]) {
      const result = await captureCliCommand('validate', [config])

      // THEN: both pass, so each refusal below is the one under test
      expect(result.exitCode, `${result.stdout}${result.stderr}`).toBe(0)
    }

    // WHEN: a path reaching the open webhook's body through a second automation, and through an earlier step, are validated
    for (const config of [throughACall, throughAStep]) {
      const result = await captureCliCommand('validate', [config])

      // THEN: each is refused naming the automation, the step and the path, and suggests no way around
      expect(result.exitCode).not.toBe(0)
      const said = `${result.stdout}${result.stderr}`
      expect(said).toContain("Automation 'fetch-reply', step 'fetchReply'")
      expect(said).toContain('path')
      expect(said).not.toContain('earlier step')
    }
  } finally {
    for (const config of [signedByCarrier, literalFromOpen, throughACall, throughAStep]) {
      await cleanupTempConfigFile(config)
    }
  }
}

/** An automation handing its body's file name to the administrators' automation. */
const askForReply = (trigger: Record<string, unknown>) => ({
  name: 'ask-for-reply',
  trigger,
  actions: [
    {
      name: 'handOver',
      type: 'automation',
      operator: 'call',
      props: {
        name: 'fetch-by-hand',
        mode: 'sync',
        inputData: { file: '{{trigger.data.body.file}}' },
      },
    },
  ],
})

/** An automation downloading through the template the file it is given. */
const fetchThroughTemplate = (trigger: Record<string, unknown>, file: string) => ({
  name: 'fetch-reply',
  trigger,
  actions: [{ name: 'fetchIt', $ref: 'fetch-file', $vars: { file } }],
})

/**
 * A path reached through an action template, or through a call to an
 * automation only the team may start, is judged by who may start the
 * automation the run begins in, with the template's variables substituted
 * as a run substitutes them.
 */
async function expectReachedPathsJudgedAsTheCaller() {
  // GIVEN: the carrier's connection, a template downloading the file its
  // variable names, and an administrators' automation downloading the file it is given
  const connection = {
    name: 'carrier-sftp',
    type: 'sftp',
    props: {
      host: 'sftp.carrier.example',
      username: SFTP_ACCOUNT,
      password: '$env.CARRIER_SFTP_PASSWORD',
      hostKeyFingerprint: 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk',
    },
  }
  const fetchTemplate = {
    name: 'fetch-file',
    variables: { file: 'latest.csv' },
    action: fetchReply('outbox/$file'),
  }
  const byHand = {
    name: 'fetch-by-hand',
    trigger: manual,
    actions: [fetchReply('outbox/{{trigger.data.file}}')],
  }
  const signedByCarrier = {
    type: 'webhook',
    method: 'POST',
    auth: { type: 'bearer', token: '$env.CARRIER_REPLY_TOKEN' },
  }
  const openWebhook = { type: 'webhook', method: 'POST' }
  const appWith = (automations: ReadonlyArray<Record<string, unknown>>) =>
    JSON.stringify({
      name: 'atelier-lefort',
      env: [...VALIDATE_ENV, { key: 'CARRIER_REPLY_TOKEN', secret: true }],
      connections: [connection],
      actions: [fetchTemplate],
      automations,
    })
  const accepted = await Promise.all(
    [
      appWith([fetchThroughTemplate(signedByCarrier, '{{trigger.data.body.file}}')]),
      appWith([fetchThroughTemplate(openWebhook, 'replies.csv')]),
      appWith([askForReply(signedByCarrier), byHand]),
    ].map((config) => createTempConfigFile(config, 'json'))
  )
  const refused = await Promise.all(
    [
      {
        names: ['fetch-reply', 'fetch-file'],
        config: appWith([fetchThroughTemplate(openWebhook, '{{trigger.data.body.file}}')]),
      },
      {
        names: ['ask-for-reply', 'fetch-by-hand'],
        config: appWith([askForReply(openWebhook), byHand]),
      },
    ].map(async ({ names, config }) => ({
      names,
      file: await createTempConfigFile(config, 'json'),
    }))
  )
  try {
    // WHEN: the template run with the carrier's token or a literal file, and the call from the carrier, are validated
    for (const config of accepted) {
      const result = await captureCliCommand('validate', [config])

      // THEN: each passes, so each refusal below is the one under test
      expect(result.exitCode, `${result.stdout}${result.stderr}`).toBe(0)
    }

    // WHEN: an open webhook reaches the same path through the template, and through the call
    for (const { names, file } of refused) {
      const result = await captureCliCommand('validate', [file])

      // THEN: each is refused naming the automation the run begins in, what it went through, and the path
      const said = `${result.stdout}${result.stderr}`
      expect(result.exitCode, said).not.toBe(0)
      for (const name of names) expect(said).toContain(name)
      expect(said).toContain('path')
    }
  } finally {
    for (const config of [...accepted, ...refused.map(({ file }) => file)]) {
      await cleanupTempConfigFile(config)
    }
  }
}

async function expectSecretsKeptOutOfRuns(
  desk: Desk & { readonly ftp: FtpDouble },
  serverOutput: () => string
) {
  // GIVEN: the FTP server refusing the next login
  desk.ftp.failNext('login-refused')

  // WHEN: a refused FTP upload, an SFTP upload by key and a confidential upload run
  const refused = await runAutomation(desk, 'write-ftp-text', {
    content: 'never',
    path: 'statements/never.txt',
  })
  await runAutomation(desk, 'write-text', { content: 'by key', path: 'outbox/by-key.txt' })
  const confidential = await runAutomation(desk, 'confidential-drop', {})

  // THEN: the refused upload failed and the confidential one completed
  expect(refused.run.status).toBe('failed')
  expect(confidential.run.status).toBe('completed')
  expect(desk.sftp.readText(SFTP_ACCOUNT, '/carrier/outbox/payroll-claire-duval.txt')).toContain(
    'Claire Duval'
  )

  // AND: no run row of the app holds a password or the private key
  const everything = JSON.stringify(
    (
      await desk.executeQuery(
        `SELECT r.*, s.input AS step_input, s.output AS step_output, s.error AS step_error
           FROM system.automation_runs r LEFT JOIN system.automation_run_steps s ON s.run_id = r.id`
      )
    ).rows
  )
  const keyBody = desk.sftp.clientKey.privateKey.split('\n')[1] ?? ''
  for (const secret of [FTP_PASSWORD, SFTP_PASSWORD, keyBody]) {
    expect(everything).not.toContain(secret)
    expect(serverOutput()).not.toContain(secret)
  }

  // AND: the confidential run's rows hold neither the file name nor its content
  const confidentialRows = JSON.stringify(
    (
      await desk.executeQuery('SELECT * FROM system.automation_run_steps WHERE run_id = $1', [
        confidential.run.id,
      ])
    ).rows
  )
  expect(confidentialRows).not.toContain('payroll-claire-duval')
  expect(confidentialRows).not.toContain('3,412.00')
}

type BootFixtures = {
  readonly startServerWithSchema: (app: never, options?: never) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: { email: string }) => Promise<unknown>
}

async function expectPrivateServerRefusedUnlessListed(fixtures: BootFixtures, desk: Desk) {
  // GIVEN: the desk with the private-network lift blanked
  desk.sftp.tree(SFTP_ACCOUNT).mkdirp('/carrier/outbox')
  const sessionsBefore = desk.sftp.sessions.length
  await fixtures.startServerWithSchema(
    furnitureApp(desk.sftp) as never,
    {
      env: { ...deskEnv(desk.sftp), SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' },
      freshDatabase: true,
    } as never
  )
  await fixtures.createAuthenticatedAdmin({ email: 'paul@atelier-lefort.example' })

  // WHEN: a listing runs against the server on 127.0.0.1
  const refused = await runAutomation(desk, 'quick-list', {})

  // THEN: it failed with the unreachable message, and the server saw nothing
  expect(refused.run.status).toBe('failed')
  expect(refused.error.toLowerCase()).toContain('unreachable')
  expect(desk.sftp.sessions).toHaveLength(sessionsBefore)

  // GIVEN: the same desk with the server's host and port listed
  await fixtures.startServerWithSchema(
    furnitureApp(desk.sftp) as never,
    {
      env: {
        ...deskEnv(desk.sftp),
        SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
        SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: desk.sftp.allowListEntry,
      },
      stopPreviousFirst: true,
      freshDatabase: true,
    } as never
  )
  await fixtures.createAuthenticatedAdmin({ email: 'paul@atelier-lefort.example' })

  // WHEN / THEN: the same listing goes through
  const allowed = await runAutomation(desk, 'quick-list', {})
  expect(allowed.run.status).toBe('completed')
  expect(desk.sftp.sessions.length).toBeGreaterThan(sessionsBefore)
}

async function expectUnlistedServersRefused(
  fixtures: BootFixtures,
  desk: Desk & { readonly ftp: FtpDouble }
) {
  const bootAllowing = async (allowHosts: string) => {
    await fixtures.startServerWithSchema(
      furnitureApp(desk.sftp, desk.ftp) as never,
      {
        env: { ...deskEnv(desk.sftp, desk.ftp), SOVRIUM_EGRESS_ALLOW_HOSTS: allowHosts },
        stopPreviousFirst: true,
        freshDatabase: true,
      } as never
    )
    await fixtures.createAuthenticatedAdmin({ email: 'paul@atelier-lefort.example' })
  }
  const sendStatement = (month: string) =>
    runAutomation(desk, 'write-ftp-text', {
      content: `Statement of ${month}`,
      path: `${month}.txt`,
    })

  // GIVEN: a desk whose operator lists the payment partner alone
  desk.sftp.tree(SFTP_ACCOUNT).mkdirp('/carrier/outbox')
  await bootAllowing('api.payments.example')

  // WHEN: a listing runs on the SFTP server and an upload on the FTP one
  const overSftp = await runAutomation(desk, 'quick-list', {})
  const overFtp = await sendStatement('november')

  // THEN: each step failed with the unreachable message, and no server saw a session
  for (const refused of [overSftp, overFtp]) {
    expect(refused.run.status).toBe('failed')
    expect(refused.error.toLowerCase()).toContain('unreachable')
  }
  expect(desk.sftp.sessions).toHaveLength(0)
  expect(desk.ftp.sessions).toHaveLength(0)

  // GIVEN: the same desk with the address of its two servers listed
  await bootAllowing(`api.payments.example,${desk.sftp.host}`)

  // WHEN / THEN: the same two steps go through
  expect((await runAutomation(desk, 'quick-list', {})).run.status).toBe('completed')
  expect((await sendStatement('december')).run.status).toBe('completed')
}

async function expectOversizedDownloadRefused(fixtures: BootFixtures, desk: Desk) {
  // GIVEN: a 5,000-byte report and a desk bounded at 2,048 bytes
  desk.sftp.seed(SFTP_ACCOUNT, {
    '/carrier/replies/huge.csv': 'reference,status\n' + 'x'.repeat(5000),
  })
  await fixtures.startServerWithSchema(
    furnitureApp(desk.sftp) as never,
    {
      env: { ...deskEnv(desk.sftp), SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES: '2048' },
      freshDatabase: true,
    } as never
  )
  await fixtures.createAuthenticatedAdmin({ email: 'paul@atelier-lefort.example' })

  // WHEN: it is downloaded
  const { run, error } = await runAutomation(desk, 'import-deliveries', {
    path: 'replies/huge.csv',
  })

  // THEN: the step failed on the bound, after reading no more than the bound and a chunk
  expect(run.status).toBe('failed')
  expect(error).toContain('SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES')
  const download = desk.sftp
    .operations(SFTP_ACCOUNT)
    .filter((op) => op.op === 'download' && op.path === '/carrier/replies/huge.csv')
    .at(-1)
  expect(download?.bytes ?? 0).toBeLessThan(5000)

  // AND: no record was filed from it
  const count = await desk.executeQuery('SELECT count(*)::int AS n FROM "delivery_reports"')
  expect(count.rows[0]?.n).toBe(0)

  // WHEN: the desk boots with a bound under 1024
  const refusal = await bootRefusal(
    fixtures.startServerWithSchema(
      furnitureApp(desk.sftp) as never,
      {
        env: { ...deskEnv(desk.sftp), SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES: '100' },
        freshDatabase: true,
      } as never
    )
  )

  // THEN: the boot is refused naming the variable
  expect(refusal).toBeDefined()
  expect(refusal).toContain('SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES')
}

async function expectDisabledUploadRefusesBoot(fixtures: BootFixtures, sftp: SftpDouble) {
  // GIVEN: a host that switches uploads off
  const sessionsBefore = sftp.sessions.length
  const env = { ...deskEnv(sftp), SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'transfer.upload' }

  // WHEN: the desk, which uploads orders, starts on it
  const refusal = await bootRefusal(
    fixtures.startServerWithSchema(furnitureApp(sftp) as never, { env } as never)
  )

  // THEN: the boot is refused naming the variable, an automation and its step
  expect(refusal).toBeDefined()
  expect(refusal).toContain('SOVRIUM_AUTOMATION_DISABLED_ACTIONS')
  expect(refusal).toContain('drop-orders')
  expect(refusal).toContain('transfer.upload')

  // AND: an app holding only the listing starts on the same host
  const listingOnly = {
    ...furnitureApp(sftp),
    automations: automations.filter((automation) => automation.name === 'quick-list'),
  }
  await fixtures.startServerWithSchema(listingOnly as never, { env, freshDatabase: true } as never)
  expect(sftp.sessions).toHaveLength(sessionsBefore)
}

// ─── Servers that accept a connection and never speak (DEC-1485) ───────────

/**
 * A TCP listener on 127.0.0.1 that accepts every connection and never writes
 * a byte: no SSH banner, no FTP greeting. Neither harness double can be told
 * to stay silent before its banner, so this one lives in the spec; it counts
 * the connections it accepted and the ones still open.
 */
interface SilentServer {
  readonly port: number
  accepted(): number
  open(): number
  close(): Promise<void>
}

async function silentServer(): Promise<SilentServer> {
  const sockets = new Set<Socket>()
  let accepted = 0
  const server = createServer((socket) => {
    accepted += 1
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => undefined)
    // Read what the client sends (an SSH client speaks first), answer nothing.
    socket.resume()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    port,
    accepted: () => accepted,
    open: () => sockets.size,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

/** The desk pointed at two silent servers, each listing with a 2-second deadline. */
const silentDesk = (sftpPort: number, ftpPort: number) => ({
  name: 'atelier-lefort',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'Delivery Reports',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
    },
  ],
  env: [{ key: 'SILENT_SERVER_PASSWORD', secret: true }],
  connections: [
    {
      name: 'silent-sftp',
      type: 'sftp' as const,
      props: {
        host: '127.0.0.1',
        port: sftpPort,
        username: SFTP_ACCOUNT,
        password: '$env.SILENT_SERVER_PASSWORD',
        hostKeyFingerprint: 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk',
        baseDirectory: '/carrier',
      },
    },
    {
      name: 'silent-ftps',
      type: 'ftp' as const,
      props: {
        host: '127.0.0.1',
        port: ftpPort,
        username: 'transfer',
        password: '$env.SILENT_SERVER_PASSWORD',
        baseDirectory: '/',
      },
    },
  ],
  automations: [
    {
      name: 'silent-sftp-list',
      trigger: manual,
      actions: [transfer('list', { connection: 'silent-sftp', timeout: 2000 })],
    },
    {
      name: 'silent-ftps-list',
      trigger: manual,
      actions: [transfer('list', { connection: 'silent-ftps', timeout: 2000 })],
    },
  ],
})

async function expectSilentServersFailAtDeadline(
  fixtures: BootFixtures,
  desk: Pick<Desk, 'request' | 'executeQuery'>
) {
  // GIVEN: an SFTP and an FTP server that accept the connection and never send a banner or a greeting
  const sftpSilence = await silentServer()
  const ftpSilence = await silentServer()
  try {
    await fixtures.startServerWithSchema(
      silentDesk(sftpSilence.port, ftpSilence.port) as never,
      { env: { SILENT_SERVER_PASSWORD: 'Silent-Server-4kP9wQ2' }, freshDatabase: true } as never
    )
    await fixtures.createAuthenticatedAdmin({ email: 'paul@atelier-lefort.example' })

    for (const [automation, silence] of [
      ['silent-sftp-list', sftpSilence],
      ['silent-ftps-list', ftpSilence],
    ] as const) {
      // WHEN: a listing with a 2-second deadline runs against it
      const startedAt = Date.now()
      const { run, error } = await runAutomation(desk, automation, {})
      const elapsed = Date.now() - startedAt

      // THEN: the step failed at its deadline, not later
      expect(run.status, automation).toBe('failed')
      expect(error.toLowerCase(), automation).toMatch(/timed out/)
      expect(elapsed, automation).toBeLessThan(15_000)

      // AND: the server saw the connection, and the step closed it
      expect(silence.accepted(), automation).toBeGreaterThan(0)
      await expect.poll(() => silence.open(), { timeout: 5000 }).toBe(0)
    }
  } finally {
    await sftpSilence.close()
    await ftpSilence.close()
  }
}

async function expectRenameNeverReplaces(desk: Desk & { readonly ftp: FtpDouble }) {
  // GIVEN: a processed reply whose name the archive already holds, on the SFTP server
  desk.sftp.seed(SFTP_ACCOUNT, {
    '/carrier/replies/done.csv': 'reference\nCMD-4413\n',
    '/carrier/replies/stale.csv': 'old',
    '/carrier/archive/done.csv': 'reference\nCMD-4411\n',
  })
  const sftpOpsBefore = desk.sftp.operations(SFTP_ACCOUNT).length

  // WHEN: the reply is archived under that name
  const sftpRun = await runAutomation(desk, 'archive-reply', {
    name: 'done.csv',
    stale: 'stale.csv',
  })

  // THEN: the step failed saying the name is taken, and no rename request reached the server
  expect(sftpRun.run.status).toBe('failed')
  expect(sftpRun.error).toContain('already has that name')
  const sftpRenames = desk.sftp
    .operations(SFTP_ACCOUNT)
    .slice(sftpOpsBefore)
    .filter((op) => op.op === 'rename')
  expect(sftpRenames).toEqual([])

  // AND: both files keep their content
  expect(desk.sftp.readText(SFTP_ACCOUNT, '/carrier/archive/done.csv')).toBe(
    'reference\nCMD-4411\n'
  )
  expect(desk.sftp.readText(SFTP_ACCOUNT, '/carrier/replies/done.csv')).toBe(
    'reference\nCMD-4413\n'
  )

  // GIVEN: the same on the accountant's FTP server: a statement whose name the archive holds
  desk.ftp.seed('transfer', {
    '/statements/2026-10.txt': 'October, corrected',
    '/archive/2026-10.txt': 'October',
  })
  const ftpOpsBefore = desk.ftp.operations('transfer').length

  // WHEN: the statement is archived under that name
  const ftpRun = await runAutomation(desk, 'archive-statement', { name: '2026-10.txt' })

  // THEN: the step failed, no rename request reached the server, and both files are as they were
  expect(ftpRun.run.status).toBe('failed')
  expect(ftpRun.error).toContain('already has that name')
  const ftpRenames = desk.ftp
    .operations('transfer')
    .slice(ftpOpsBefore)
    .filter((op) => op.op === 'rename')
  expect(ftpRenames).toEqual([])
  expect(desk.ftp.readText('transfer', '/archive/2026-10.txt')).toBe('October')
  expect(desk.ftp.readText('transfer', '/statements/2026-10.txt')).toBe('October, corrected')

  // AND: a rename to a free name goes through (control)
  desk.ftp.seed('transfer', { '/statements/2026-09.txt': 'September' })
  const free = await runAutomation(desk, 'archive-statement', { name: '2026-09.txt' })
  expect(free.run.status).toBe('completed')
  expect(desk.ftp.readText('transfer', '/archive/2026-09.txt')).toBe('September')
}

async function expectTransferBoundCappedAt256MiB(fixtures: BootFixtures, sftp: SftpDouble) {
  // WHEN: the desk boots with a bound one byte over 256 MiB
  const refusal = await bootRefusal(
    fixtures.startServerWithSchema(
      furnitureApp(sftp) as never,
      {
        env: { ...deskEnv(sftp), SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES: '268435457' },
        freshDatabase: true,
      } as never
    )
  )

  // THEN: the boot is refused naming the variable
  expect(refusal).toBeDefined()
  expect(refusal).toContain('SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES')

  // AND: exactly 256 MiB boots (control)
  await fixtures.startServerWithSchema(
    furnitureApp(sftp) as never,
    {
      env: { ...deskEnv(sftp), SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES: '268435456' },
      freshDatabase: true,
    } as never
  )
}

async function expectConfidentialErrorNamesNoPath(desk: Desk) {
  // GIVEN: a server refusing the next file it is asked to create
  desk.sftp.failNext('permission-denied', { op: 'upload' })

  // WHEN: the confidential payroll upload runs
  const { run, error } = await runAutomation(desk, 'confidential-drop', {})

  // THEN: the step failed, and says the file could not be written
  expect(run.status).toBe('failed')
  expect(error).not.toBe('')

  // AND: neither its error nor any row of its run names the remote directory or the file
  const rows = JSON.stringify(
    (
      await desk.executeQuery(
        `SELECT r.error AS run_error, s.error AS step_error, s.output AS step_output
           FROM system.automation_runs r LEFT JOIN system.automation_run_steps s ON s.run_id = r.id
          WHERE r.id = $1`,
        [run.id]
      )
    ).rows
  )
  for (const said of [error, rows]) {
    expect(said).not.toContain('outbox')
    expect(said).not.toContain('payroll-claire-duval')
  }
}

// ─── Specs ──────────────────────────────────────────────────────────────────

/** What the script's criterion takes: the server, its administrator, the runs and a partner's server. */
type ScriptTransferFixtures = Pick<ServerFixtures, 'startServerWithSchema'> & {
  readonly createAuthenticatedAdmin: (data: { email: string }) => Promise<unknown>
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly sftpDouble: (options?: SftpDoubleOptions) => Promise<SftpDouble>
}

/** On a run received mail started, a script asks nothing of the carrier's server; a webhook's run does all five. */
const expectScriptToTransferNothingOnMail = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  request,
  executeQuery,
  sftpDouble,
}: ScriptTransferFixtures): Promise<void> => {
  // GIVEN: a carrier's server holding a reply and an old one for two orders, a script that lists,
  // downloads, writes, renames and deletes by the order's number, and an upload step after it
  const sftp = await sftpDouble(
    sftpAccount(
      Object.fromEntries(
        ['CMD-4417', 'CMD-4418'].flatMap((order) => [
          [`/carrier/replies/${order}.txt`, 'accepted'],
          [`/carrier/replies/${order}-old.txt`, 'pending'],
        ])
      )
    )
  )
  sftp.tree(SFTP_ACCOUNT).mkdirp('/carrier/outbox')
  sftp.tree(SFTP_ACCOUNT).mkdirp('/carrier/archive')
  const app = furnitureApp(sftp)
  await startServerWithSchema(
    {
      ...app,
      env: [...app.env, scriptRelayEnvKey],
      automations: scriptBothWays(
        `list: () => actions.transfer.list({
           connection: 'carrier-sftp', path: 'replies', pattern: order + '*',
         }),
         download: () => actions.transfer.download({
           connection: 'carrier-sftp', path: 'replies/' + order + '.txt',
         }),
         upload: () => actions.transfer.upload({
           connection: 'carrier-sftp', path: 'outbox/' + order + '.txt', content: 'Order ' + order,
         }),
         rename: () => actions.transfer.rename({
           connection: 'carrier-sftp',
           from: 'replies/' + order + '.txt', to: 'archive/' + order + '.txt',
         }),
         delete: () => actions.transfer.delete({
           connection: 'carrier-sftp', path: 'replies/' + order + '-old.txt',
         }),`,
        [
          transfer('upload', {
            connection: 'carrier-sftp',
            path: 'outbox/mail-received.txt',
            content: 'A message was received.',
          }),
        ]
      ),
    } as never,
    { env: { ...deskEnv(sftp), ...scriptRelayEnv }, freshDatabase: true } as never
  )
  await createAuthenticatedAdmin({ email: 'paul@atelier-lefort.example' })
  const files = (directory: string) =>
    sftp.list(SFTP_ACCOUNT, `/carrier/${directory}`).map((entry) => entry.name)

  // WHEN: a message about order CMD-4417 is relayed
  const onMail = await callsOnMail(request, executeQuery, 'CMD-4417')

  // THEN: each of the five calls is refused
  expect(onMail).toEqual({
    list: REFUSED_ON_MAIL,
    download: REFUSED_ON_MAIL,
    upload: REFUSED_ON_MAIL,
    rename: REFUSED_ON_MAIL,
    delete: REFUSED_ON_MAIL,
  })

  // AND: the server was asked nothing about that order, and holds the declared step's file alone
  expect(JSON.stringify(sftp.operations(SFTP_ACCOUNT))).not.toContain('CMD-4417')
  expect(sftp.operations(SFTP_ACCOUNT).map((operation) => operation.op)).not.toContain('list')
  expect(files('outbox')).toEqual(['mail-received.txt'])

  // WHEN: the same script is started by a webhook, about order CMD-4418
  const onHook = await callsOnHook(request, executeQuery, 'CMD-4418')

  // THEN: all five are done on the server
  expect(onHook).toEqual({
    list: 'done',
    download: 'done',
    upload: 'done',
    rename: 'done',
    delete: 'done',
  })
  expect(files('outbox').toSorted()).toEqual(['CMD-4418.txt', 'mail-received.txt'])
  expect(files('archive')).toEqual(['CMD-4418.txt'])
  expect(files('replies').toSorted()).toEqual(['CMD-4417-old.txt', 'CMD-4417.txt'])
}

test.describe('US-AUTOMATIONS-ACTIONS-TRANSFER: Move Files to and from a Partner Server', () => {
  test(
    "APP-AUTOMATION-ACTION-TRANSFER-001: An upload over SFTP writes the file a previous step made under the connection's base directory, byte for byte, by a temporary name renamed to the final one, and its output names the remote path and the size",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: the carrier's server and the furniture maker's desk
      const sftp = await sftpDouble(sftpAccount())
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp)
      // WHEN: the criterion's automation runs against the server double
      // THEN: the server's recording and the run say what the criterion states (see expectUploadByTemporaryName)
      await expectUploadByTemporaryName({ request, executeQuery, sftp })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-002: A download over SFTP stores the server file in the app storage as a file a later step reads, and a CSV downloaded that way becomes records',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: the carrier's server and the desk
      const sftp = await sftpDouble(sftpAccount())
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp)
      // WHEN: the criterion's automation runs against the server double
      // THEN: the server's recording and the run say what the criterion states (see expectDownloadBecomesRecords)
      await expectDownloadBecomesRecords({ request, executeQuery, sftp })
    }
  )

  test(
    "APP-AUTOMATION-ACTION-TRANSFER-003: A listing answers one directory's entries with their name, path, kind, size and date, sorted by name, filtered by a pattern, cut at maxEntries with truncated true",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: the carrier's server and the desk
      const sftp = await sftpDouble(sftpAccount())
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp)
      // WHEN: the criterion's automation runs against the server double
      // THEN: the server's recording and the run say what the criterion states (see expectListingFilteredSortedAndCut)
      await expectListingFilteredSortedAndCut({ request, executeQuery, sftp })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-004: A rename moves a processed file into an archive directory and a delete removes a file, each one request to the server',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: the carrier's server and the desk
      const sftp = await sftpDouble(sftpAccount())
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp)
      // WHEN: the criterion's automation runs against the server double
      // THEN: the server's recording and the run say what the criterion states (see expectRenameAndDelete)
      await expectRenameAndDelete({ request, executeQuery, sftp })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-005: An SFTP connection signs in with a private key read from the environment, and with a password read from the environment',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: a server accepting both the generated key and the password
      const sftp = await sftpDouble(sftpAccount())
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp)
      // WHEN: the criterion's automation runs against the server double
      // THEN: the server's recording and the run say what the criterion states (see expectKeyAndPasswordSignIn)
      await expectKeyAndPasswordSignIn({ request, executeQuery, sftp })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-006: An SFTP connection without a host key fingerprint, or a credential written as a literal in place of an environment variable, is refused at validate naming the connection and the property',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the files and configs the criterion names (see expectValidateRefusesSftpConnection)
      // WHEN: they are run through the step or the command
      // THEN: the outcome is the one the criterion states
      await expectValidateRefusesSftpConnection()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-007: A server presenting a host key other than the fingerprint fails the step before any sign-in attempt reaches it, and the run says the host key did not match',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: the carrier's server and the desk
      const sftp = await sftpDouble(sftpAccount())
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp)
      // WHEN: the criterion's automation runs against the server double
      // THEN: the server's recording and the run say what the criterion states (see expectHostKeyMismatchStopsBeforeSignIn)
      await expectHostKeyMismatchStopsBeforeSignIn({ request, executeQuery, sftp })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-008: An upload over FTP runs TLS on the control and data connections, the certificate checked against the authority the connection names, and a certificate no named or system authority signed fails the step before the password is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
      ftpDouble,
    }) => {
      // GIVEN: the accountant's server, which requires TLS, trusted through its own certificate
      const sftp = await sftpDouble(sftpAccount())
      const ftp = await ftpDouble(ftpAccount('required'))
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp, ftp)

      // WHEN / THEN: the upload runs under TLS end to end
      await expectFtpsUploadUnderTls({ request, executeQuery, sftp, ftp })

      // GIVEN: the same desk whose connection names no authority
      await startServerWithSchema(furnitureApp(sftp, ftp, { ca: undefined }) as never, {
        env: deskEnv(sftp, ftp),
        stopPreviousFirst: true,
        freshDatabase: true,
      })
      await createAuthenticatedAdmin({ email: 'paul@atelier-lefort.example' })
      const loginsBefore = ftp.operations().filter((op) => op.op === 'login').length

      // WHEN: the same upload runs against a certificate the system does not trust
      const { run, error } = await runAutomation(
        { request, executeQuery, sftp, ftp },
        'write-ftp-text',
        {
          content: 'never',
          path: 'statements/never.txt',
        }
      )

      // THEN: the step failed and the password never reached the server
      expect(run.status).toBe('failed')
      expect(error).not.toContain(FTP_PASSWORD)
      expect(ftp.operations().filter((op) => op.op === 'login')).toHaveLength(loginsBefore)
      expect(ftp.readFile('transfer', '/statements/never.txt')).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-009: An FTP connection with TLS off is refused at validate for a host other than localhost, 127.0.0.1 or ::1, and a connection requiring TLS fails against a server that offers none without sending the password',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
      ftpDouble,
    }) => {
      // GIVEN / WHEN / THEN: a remote clear-text FTP server is refused at validate
      await expectValidateRefusesRemoteClearFtp()

      // GIVEN: a server on this machine that offers no TLS, and a connection requiring it
      const sftp = await sftpDouble(sftpAccount())
      const ftp = await ftpDouble(ftpAccount('off'))
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp, ftp)
      // WHEN: the criterion's automation runs against the server double (see expectNoLoginWithoutTls)
      // THEN: the server's recording and the run say what the criterion states
      await expectNoLoginWithoutTls({ request, executeQuery, sftp, ftp })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-010: With the private-network lift off, a step whose server is on a private address fails with the one unreachable message and the server sees no connection, and listing the host and port lets the same step through',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: the carrier's server
      const sftp = await sftpDouble(sftpAccount())
      // WHEN: the criterion's automation runs against the server double (see expectPrivateServerRefusedUnlessListed)
      // THEN: the server's recording and the run say what the criterion states
      await expectPrivateServerRefusedUnlessListed(
        { startServerWithSchema, createAuthenticatedAdmin } as never,
        { request, executeQuery, sftp }
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-011: A server that stops answering fails the step at its timeout, the deadline covering connection, sign-in and transfer together',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: the carrier's server and the desk
      const sftp = await sftpDouble(sftpAccount())
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp)
      // WHEN: the criterion's automation runs against the server double (see expectStallFailsAtDeadline)
      // THEN: the server's recording and the run say what the criterion states
      await expectStallFailsAtDeadline({ request, executeQuery, sftp })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-012: A connection dropped in the middle of an upload fails the step once, without a retry, and the name the step was given never holds a partial file',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: the carrier's server and the desk
      const sftp = await sftpDouble(sftpAccount())
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp)
      // WHEN: the criterion's automation runs against the server double (see expectDroppedUploadNotRetried)
      // THEN: the server's recording and the run say what the criterion states
      await expectDroppedUploadNotRetried({ request, executeQuery, sftp })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-013: A connection dropped in the middle of a download is retried as the step retry says, the second attempt succeeds, and no partial file is kept',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: the carrier's server and the desk
      const sftp = await sftpDouble(sftpAccount())
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp)
      // WHEN: the criterion's automation runs against the server double (see expectDroppedDownloadRetried)
      // THEN: the server's recording and the run say what the criterion states
      await expectDroppedDownloadRetried({ request, executeQuery, sftp })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-014: A download larger than SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES fails as its bytes arrive and nothing of it is stored, and a value of that variable outside its range refuses the boot naming it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: the carrier's server
      const sftp = await sftpDouble(sftpAccount())
      // WHEN: the criterion's automation runs against the server double (see expectOversizedDownloadRefused)
      // THEN: the server's recording and the run say what the criterion states
      await expectOversizedDownloadRefused(
        { startServerWithSchema, createAuthenticatedAdmin } as never,
        { request, executeQuery, sftp }
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-015: A path holding a .. segment, a leading slash or a control character fails the step before any connection, and a name with spaces and accents is written under the base directory as given',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: the carrier's server and the desk
      const sftp = await sftpDouble(sftpAccount())
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp)
      // WHEN: the criterion's automation runs against the server double (see expectEscapingPathsRefused)
      // THEN: the server's recording and the run say what the criterion states
      await expectEscapingPathsRefused({ request, executeQuery, sftp })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-016: An upload to a name that already exists fails and leaves the server file untouched, and ifExists replace overwrites it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: the carrier's server and the desk
      const sftp = await sftpDouble(sftpAccount())
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp)
      // WHEN: the criterion's automation runs against the server double (see expectExistingNameKept)
      // THEN: the server's recording and the run say what the criterion states
      await expectExistingNameKept({ request, executeQuery, sftp })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-017: A transfer path read from the data of a public webhook is refused at validate, whether the webhook is the automation trigger or one entry of its triggers',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the files and configs the criterion names (see expectPublicWebhookPathRefused)
      // WHEN: they are run through the step or the command
      // THEN: the outcome is the one the criterion states
      await expectPublicWebhookPathRefused()
    }
  )

  test(
    "APP-AUTOMATION-ACTION-TRANSFER-018: No run row, step output, error or server log holds a connection's password or key, and a confidential automation's run rows hold no remote file name and no content",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
      ftpDouble,
      serverOutput,
    }) => {
      // GIVEN: the desk with both servers
      const sftp = await sftpDouble(sftpAccount())
      const ftp = await ftpDouble(ftpAccount('required'))
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp, ftp)
      // WHEN: the criterion's automation runs against the server double (see expectSecretsKeptOutOfRuns)
      // THEN: the server's recording and the run say what the criterion states
      await expectSecretsKeptOutOfRuns({ request, executeQuery, sftp, ftp }, serverOutput)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-019: With transfer.upload listed in SOVRIUM_AUTOMATION_DISABLED_ACTIONS, an app declaring an upload step refuses to start naming the variable, the automation and the step, and an app holding only a listing starts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, sftpDouble }) => {
      // GIVEN: the carrier's server
      const sftp = await sftpDouble(sftpAccount())
      // WHEN: the criterion's automation runs against the server double (see expectDisabledUploadRefusesBoot)
      // THEN: the server's recording and the run say what the criterion states
      await expectDisabledUploadRefusesBoot(
        { startServerWithSchema, createAuthenticatedAdmin } as never,
        sftp
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-020: An SFTP server that never sends its banner, and an FTP server that never sends its greeting, each fail the step at its timeout, and the step closes the connection it opened',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, executeQuery, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: two servers that accept a connection and never speak (see expectSilentServersFailAtDeadline)
      // WHEN: a listing with a 2-second deadline runs against each
      // THEN: each step fails at its deadline and its connection is closed
      await expectSilentServersFailAtDeadline(
        { startServerWithSchema, createAuthenticatedAdmin } as never,
        { request, executeQuery }
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-021: A rename onto a name that already holds a file fails without a rename request reaching the server, and both files keep their content, over SFTP and over FTP',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
      ftpDouble,
    }) => {
      // GIVEN: the desk with both servers
      const sftp = await sftpDouble(sftpAccount())
      const ftp = await ftpDouble(ftpAccount('required'))
      ftp.tree('transfer').mkdirp('/archive')
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp, ftp)
      // WHEN: a file is renamed onto a taken name on each server (see expectRenameNeverReplaces)
      // THEN: the servers' recordings say no rename was sent and both files are kept
      await expectRenameNeverReplaces({ request, executeQuery, sftp, ftp })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-022: A SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES above 268435456 refuses the boot naming the variable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, sftpDouble }) => {
      // GIVEN: the carrier's server
      const sftp = await sftpDouble(sftpAccount())
      // WHEN: the desk boots with a bound over 256 MiB (see expectTransferBoundCappedAt256MiB)
      // THEN: the boot is refused naming the variable, and 256 MiB boots
      await expectTransferBoundCappedAt256MiB(
        { startServerWithSchema, createAuthenticatedAdmin } as never,
        sftp
      )
    }
  )

  test(
    "APP-AUTOMATION-ACTION-TRANSFER-023: The failed upload of a confidential automation leaves no remote directory or file name in its run's error",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
    }) => {
      // GIVEN: the carrier's server and the desk
      const sftp = await sftpDouble(sftpAccount())
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp)
      // WHEN: the confidential upload is refused by the server (see expectConfidentialErrorNamesNoPath)
      // THEN: no row of its run names the remote directory or the file
      await expectConfidentialErrorNamesNoPath({ request, executeQuery, sftp })
    }
  )

  test(
    "APP-AUTOMATION-ACTION-TRANSFER-024: A transfer step of an automation a stranger may start, directly or through a call from such an automation, is refused at validate when a path holds any template, even one read from an earlier step, and accepted with a literal path or a path from a caller holding the team's token",
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a path signed by the carrier, a literal path, and two paths reaching an open webhook's body indirectly
      // WHEN: each app is validated (see expectOpenAutomationPathsLiteral)
      // THEN: the first two pass and the two others are refused
      await expectOpenAutomationPathsLiteral()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-025: A transfer path reached through an action template, its variables substituted, or through a call to an automation only the team may start is judged by who may start the automation the run begins in, so run data from an open webhook is refused at validate either way, and the same roads from a caller holding the team token pass',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a download template and an administrators' automation, reached from the carrier's signed webhook and from an open webhook
      // WHEN: each app is validated (see expectReachedPathsJudgedAsTheCaller)
      // THEN: the signed and literal roads pass, and the open roads are refused naming the automation the run begins in
      await expectReachedPathsJudgedAsTheCaller()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-026: In a run started by received mail, no file operation a script calls reaches the server, a list and a download included, while a transfer step of the automation runs, and the same script started by a webhook does all five',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      request,
      executeQuery,
      sftpDouble,
    }) => {
      // GIVEN: a carrier's server holding files for two orders, a script that does the five operations by the order's number, and an upload step after it
      // WHEN: a message about an order is relayed, then the same script is started by a webhook
      // THEN: the first run is refused each call and writes the declared step's file alone, and the second does all five (see expectScriptToTransferNothingOnMail)
      await expectScriptToTransferNothingOnMail({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        executeQuery,
        sftpDouble,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-027: With SOVRIUM_EGRESS_ALLOW_HOSTS set, a step whose SFTP or FTP server is on a host the list does not name fails with the one unreachable message and the server sees no session, and listing the host lets the same steps through',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
      ftpDouble,
    }) => {
      // GIVEN: the carrier's SFTP server and the accountant's FTP server
      const sftp = await sftpDouble(sftpAccount())
      const ftp = await ftpDouble(ftpAccount('required'))
      // WHEN: the steps run with neither host listed, then with both (see expectUnlistedServersRefused)
      // THEN: the servers' recordings and the runs say what the criterion states
      await expectUnlistedServersRefused(
        { startServerWithSchema, createAuthenticatedAdmin } as never,
        { request, executeQuery, sftp, ftp }
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TRANSFER-REGRESSION: A developer drops an export on a partner server, lists its replies, imports the new one and archives it',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      sftpDouble,
      ftpDouble,
      serverOutput,
    }) => {
      // GIVEN: the carrier's and the accountant's servers, and the desk booted once for the steps that share it
      const sftp = await sftpDouble(sftpAccount())
      const ftp = await ftpDouble(ftpAccount('required'))
      await openDesk({ startServerWithSchema, createAuthenticatedAdmin } as never, sftp, ftp)
      const desk = { request, executeQuery, sftp, ftp }

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-001: an upload lands by a temporary name renamed to the final one', async () => {
        await expectUploadByTemporaryName(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-002: a downloaded CSV becomes records', async () => {
        await expectDownloadBecomesRecords(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-003: a listing is filtered, sorted and cut', async () => {
        await expectListingFilteredSortedAndCut(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-004: a reply is archived and a stale one removed', async () => {
        await expectRenameAndDelete(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-005: a key and a password both sign in', async () => {
        await expectKeyAndPasswordSignIn(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-007: another host key stops the step before sign-in', async () => {
        await expectHostKeyMismatchStopsBeforeSignIn(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-008: an FTP upload runs under TLS end to end', async () => {
        await expectFtpsUploadUnderTls(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-011: a server that stops answering fails at the deadline', async () => {
        await expectStallFailsAtDeadline(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-012: an upload cut halfway is not retried', async () => {
        await expectDroppedUploadNotRetried(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-013: a download cut halfway is retried', async () => {
        await expectDroppedDownloadRetried(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-015: an escaping path is refused before connecting', async () => {
        await expectEscapingPathsRefused(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-016: an existing name is kept unless replace', async () => {
        await expectExistingNameKept(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-018: no credential reaches a run row or the log', async () => {
        await expectSecretsKeptOutOfRuns(desk, serverOutput)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-023: a confidential upload refused by the server names no path', async () => {
        await expectConfidentialErrorNamesNoPath(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-021: a rename onto a taken name sends no rename, on SFTP and FTP', async () => {
        ftp.tree('transfer').mkdirp('/archive')
        await expectRenameNeverReplaces(desk)
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-006: a missing fingerprint and a literal password are refused at validate', async () => {
        await expectValidateRefusesSftpConnection()
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-017: a path from a public webhook is refused at validate', async () => {
        await expectPublicWebhookPathRefused()
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-024: an automation anyone may start names its paths literally', async () => {
        await expectOpenAutomationPathsLiteral()
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-025: a path reached through a template or a call is judged as the caller', async () => {
        await expectReachedPathsJudgedAsTheCaller()
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-009: clear-text FTP is refused, at validate and against a server without TLS', async () => {
        await expectValidateRefusesRemoteClearFtp()
        const clearFtp = await ftpDouble(ftpAccount('off'))
        await openDesk(
          { startServerWithSchema, createAuthenticatedAdmin } as never,
          sftp,
          clearFtp,
          { freshDatabase: true }
        )
        await expectNoLoginWithoutTls({ request, executeQuery, sftp, ftp: clearFtp })
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-010: a private server is unreachable unless listed', async () => {
        await expectPrivateServerRefusedUnlessListed(
          { startServerWithSchema, createAuthenticatedAdmin } as never,
          desk
        )
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-027: a server off the list of allowed hosts is unreachable', async () => {
        // Servers of its own: the step counts every session they ever saw.
        await expectUnlistedServersRefused(
          { startServerWithSchema, createAuthenticatedAdmin } as never,
          {
            request,
            executeQuery,
            sftp: await sftpDouble(sftpAccount()),
            ftp: await ftpDouble(ftpAccount('required')),
          }
        )
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-014: an oversized download fails and a bad bound refuses the boot', async () => {
        await expectOversizedDownloadRefused(
          { startServerWithSchema, createAuthenticatedAdmin } as never,
          desk
        )
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-019: a disabled upload refuses the boot, a listing starts', async () => {
        await expectDisabledUploadRefusesBoot(
          { startServerWithSchema, createAuthenticatedAdmin } as never,
          sftp
        )
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-022: a bound over 256 MiB refuses the boot', async () => {
        await expectTransferBoundCappedAt256MiB(
          { startServerWithSchema, createAuthenticatedAdmin } as never,
          sftp
        )
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-020: a server that never speaks fails at the deadline, its socket closed', async () => {
        await expectSilentServersFailAtDeadline(
          { startServerWithSchema, createAuthenticatedAdmin } as never,
          { request, executeQuery }
        )
      })

      await test.step('APP-AUTOMATION-ACTION-TRANSFER-026: a script transfers nothing on a mail run', async () => {
        await expectScriptToTransferNothingOnMail({
          startServerWithSchema,
          createAuthenticatedAdmin,
          request,
          executeQuery,
          sftpDouble,
        })
      })
    }
  )
})
