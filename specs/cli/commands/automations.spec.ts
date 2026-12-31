/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { installEnvOf } from '@/specs/fixtures/install-env'
import type { AppEncoded } from '@/domain/models/app'
import type { TenantScene } from '@/specs/fixtures/organizations'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for `sovrium automations test` — Run an Automation or One Step From the Shell
 *
 * Source: docs/user-stories/as-developer/cli/commands/automations.md
 *
 * A design studio invoices a customer from a webhook: `computeTotal` reads the
 * hours, `recordInvoice` writes the invoice, `eachLine` walks the lines. The
 * developer runs the automation, or one step of it, from the shell, on data in
 * a file or on what an earlier run carried. Every test spawns the CLI against
 * its own SQLite file; none boots a server. The assertions read what an
 * operator would see: the exit code, the printed lines, the invoices written,
 * and the runs recorded.
 */

const AUTH_SECRET = 'spec-auth-secret-spec-auth-secret-000000'

/** The invoice steps, shared by every automation of the studio. */
const INVOICE_STEPS = `      - name: computeTotal
        type: data
        operator: set
        props:
          fields:
            total: '{{trigger.data.body.hours}}'
      - name: recordInvoice
        type: record
        operator: create
        props:
          table: invoices
          data:
            customer: '{{trigger.data.body.customer}}'
            total: '{{computeTotal.result.total}}'
`

const STUDIO_APP = `name: studio-invoicing
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: invoices
    fields:
      - { id: 1, name: customer, type: single-line-text }
      - { id: 2, name: total, type: single-line-text }
automations:
  - name: invoice-customer
    trigger: { type: webhook, method: POST }
    actions:
${INVOICE_STEPS}      - name: eachLine
        type: loop
        operator: each
        props:
          items: '{{trigger.data.body.lines}}'
          actions:
            - name: noteLine
              type: data
              operator: set
              props:
                fields:
                  line: '{{loop.item}}'
  - name: invoice-light
    trigger: { type: webhook, method: POST, history: minimal }
    actions:
${INVOICE_STEPS}  - name: invoice-confidential
    confidential: true
    trigger: { type: webhook, method: POST }
    actions:
${INVOICE_STEPS}  - name: invoice-signoff
    trigger: { type: webhook, method: POST }
    actions:
      - name: askFinance
        type: approval
        operator: request
        props:
          approvers: all-admins
          message: Invoice this customer?
${INVOICE_STEPS}`

/**
 * The studio after a change: `recordInvoice` now reads a discount step added
 * before it, which no earlier run recorded (-005).
 */
const STUDIO_APP_WITH_DISCOUNT = STUDIO_APP.replace(
  `      - name: recordInvoice
        type: record
        operator: create
        props:
          table: invoices
          data:
            customer: '{{trigger.data.body.customer}}'
            total: '{{computeTotal.result.total}}'
      - name: eachLine`,
  `      - name: applyDiscount
        type: data
        operator: set
        props:
          fields:
            total: '{{computeTotal.result.total}}'
      - name: recordInvoice
        type: record
        operator: create
        props:
          table: invoices
          data:
            customer: '{{trigger.data.body.customer}}'
            total: '{{applyDiscount.result.total}}'
      - name: eachLine`
)

/** The studio after `confidential` was dropped from the confidential invoice (-007). */
const STUDIO_APP_FORGETTING_CONFIDENTIAL = STUDIO_APP.replace(
  `  - name: invoice-confidential
    confidential: true
`,
  `  - name: invoice-confidential
`
)

/** What a webhook would deliver for Atelier Dumas: twelve hours, two lines. */
const ACME_TRIGGER = { body: { customer: 'Atelier Dumas', hours: 12, lines: ['design', 'build'] } }

interface Workspace {
  readonly configPath: string
  readonly env: Record<string, string>
  readonly db: SqliteTestManager
  /** Write a JSON input file in the workspace and answer its path. */
  readonly inputFile: (name: string, content: unknown) => Promise<string>
  /** Write a second config beside the first and answer its path. */
  readonly configFile: (name: string, content: string) => Promise<string>
  readonly dispose: () => Promise<void>
}

/** The studio on its own SQLite file, addressed by an explicit DATABASE_URL. */
const studioWorkspace = async (): Promise<Workspace> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-automations-test-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, STUDIO_APP, 'utf-8')
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const db = new SqliteTestManager(join(dataDir, 'database.db'))
  return {
    configPath,
    env: { DATABASE_URL: `file:${db.path}`, SOVRIUM_DATA_DIR: dataDir, AUTH_SECRET },
    db,
    inputFile: async (name, content) => {
      const path = join(dir, name)
      await writeFile(path, JSON.stringify(content), 'utf-8')
      return path
    },
    configFile: async (name, content) => {
      const path = join(dir, name)
      await writeFile(path, content, 'utf-8')
      return path
    },
    dispose: () => rm(dir, { recursive: true, force: true }),
  }
}

/** Run `sovrium automations test <args>` in a workspace. */
const automationsTest = (ws: Workspace, args: readonly string[]) =>
  captureCliCommand('automations', ['test', ...args], { env: ws.env, timeout: 90_000 })

/** The JSON object `--json` printed, read off the last line that holds one. */
const printedJson = (stdout: string): Record<string, unknown> => {
  const line = stdout
    .split('\n')
    .map((candidate) => candidate.trim())
    .reverse()
    .find((candidate) => candidate.startsWith('{'))
  expect(line, `a JSON line in:\n${stdout}`).toBeDefined()
  return JSON.parse(line!) as Record<string, unknown>
}

/** Every invoice written, as `customer:total`, oldest first. */
const invoices = async (ws: Workspace): Promise<readonly string[]> => {
  try {
    const result = await ws.db.executeQuery('SELECT customer, total FROM invoices ORDER BY id')
    return result.rows.map(
      (row: { customer: string; total: string }) => `${row.customer}:${row.total}`
    )
  } catch (error) {
    if (String(error).includes('no such table')) return []
    throw error
  }
}

/** Every recorded run, oldest first, with its automation and trigger name. */
const recordedRuns = async (
  ws: Workspace
): Promise<readonly { id: string; automation: string; triggerName: string; status: string }[]> => {
  try {
    const result = await ws.db.executeQuery(
      `SELECT r.id, d.name AS automation, r.trigger_name AS triggerName, r.status
         FROM system_automation_runs r
         JOIN system_automation_definitions d ON d.id = r.automation_id
        ORDER BY r.created_at ASC`
    )
    return result.rows as { id: string; automation: string; triggerName: string; status: string }[]
  } catch (error) {
    if (String(error).includes('no such table')) return []
    throw error
  }
}

/** The names of the steps a run recorded, in order. */
const stepsOf = async (ws: Workspace, runId: string): Promise<readonly string[]> =>
  (
    await ws.db.executeQuery(
      'SELECT action_name AS name FROM system_automation_run_steps WHERE run_id = ? ORDER BY step_index',
      [runId]
    )
  ).rows.map((row: { name: string }) => row.name)

/** Run the whole invoice automation once on Atelier Dumas's data; answer its run id. */
const firstRun = async (ws: Workspace, automation = 'invoice-customer'): Promise<string> => {
  const input = await ws.inputFile(`${automation}.json`, { trigger: ACME_TRIGGER })
  const { stdout, stderr } = await automationsTest(ws, [
    automation,
    ws.configPath,
    '--input',
    input,
    '--json',
  ])
  const printed = printedJson(`${stdout}\n${stderr}`)
  expect(typeof printed['runId'], `${stdout}\n${stderr}`).toBe('string')
  return String(printed['runId'])
}

// ── Criterion helpers (shared by the @spec tests and the @regression steps) ──

/** -001: the whole automation runs on the input file, is recorded as a test. */
const expectWholeRunFromInput = async (ws: Workspace): Promise<string> => {
  const input = await ws.inputFile('acme.json', { trigger: ACME_TRIGGER })
  const { stdout, stderr, exitCode } = await automationsTest(ws, [
    'invoice-customer',
    ws.configPath,
    '--input',
    input,
  ])

  // It ran every step on the data in the file, with the side effect a run has
  expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
  expect(await invoices(ws)).toEqual(['Atelier Dumas:12'])
  expect(stdout).toContain('computeTotal')
  expect(stdout).toContain('recordInvoice')
  expect(stdout).toMatch(/Test run \S+: completed/)

  // And the run is recorded as a test, with every step it ran
  const runs = await recordedRuns(ws)
  expect(runs.map((run) => [run.automation, run.triggerName, run.status])).toEqual([
    ['invoice-customer', 'test', 'completed'],
  ])
  expect(await stepsOf(ws, runs[0]!.id)).toEqual(['computeTotal', 'recordInvoice', 'eachLine'])
  return runs[0]!.id
}

/** -002: one step alone on the outputs an earlier run recorded. */
const expectStepFromRun = async (ws: Workspace, earlierRunId: string): Promise<void> => {
  const { stdout, stderr, exitCode } = await automationsTest(ws, [
    'invoice-customer',
    ws.configPath,
    '--step',
    'recordInvoice',
    '--from-run',
    earlierRunId,
    '--json',
  ])

  // The step ran once more on the total the earlier run computed: a second invoice
  expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
  const printed = printedJson(stdout)
  expect(printed).toMatchObject({ automation: 'invoice-customer', step: 'recordInvoice' })
  expect(printed['status']).toBe('completed')
  expect(await invoices(ws)).toEqual(['Atelier Dumas:12', 'Atelier Dumas:12'])

  // And the test run holds that step alone: the steps around it did not run again
  const testRun = (await recordedRuns(ws)).find((run) => run.id === printed['runId'])
  expect(testRun?.triggerName).toBe('test')
  expect(await stepsOf(ws, String(printed['runId']))).toEqual(['recordInvoice'])
}

/** -003: one step alone on pinned trigger data and pinned earlier outputs. */
const expectStepFromPinnedInput = async (ws: Workspace): Promise<void> => {
  const pinned = await ws.inputFile('pinned.json', {
    trigger: { body: { customer: 'Maison Vidal' } },
    steps: { computeTotal: { total: 30 } },
  })
  const { stdout, stderr, exitCode } = await automationsTest(ws, [
    'invoice-customer',
    ws.configPath,
    '--step',
    'recordInvoice',
    '--input',
    pinned,
    '--json',
  ])

  expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
  expect(printedJson(stdout)['status']).toBe('completed')
  expect(await invoices(ws)).toContain('Maison Vidal:30')
}

/** Each refusal exits 1, says what was wrong, and adds no run and no invoice. */
const expectRefused = async (
  ws: Workspace,
  args: readonly string[],
  ...said: readonly string[]
): Promise<void> => {
  const before = { runs: (await recordedRuns(ws)).length, invoices: (await invoices(ws)).length }
  const { stdout, stderr, exitCode } = await automationsTest(ws, args)
  const out = `${stdout}\n${stderr}`
  expect(exitCode, out).toBe(1)
  for (const words of said) expect(out, args.join(' ')).toContain(words)
  expect(await recordedRuns(ws), `${args.join(' ')}: no run`).toHaveLength(before.runs)
  expect(await invoices(ws), `${args.join(' ')}: no invoice`).toHaveLength(before.invoices)
}

// ── Testing as an account (`--as`, -008 … -011) ────────────────────────────────

/**
 * The studio's front desk: members file notes, only admins file quotes, and an
 * admin-only manual export. Every table records who wrote each row.
 */
const DESK_APP = `name: studio-desk
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: notes
    fields:
      - { id: 1, name: text, type: single-line-text }
      - { id: 2, name: author, type: created-by }
    permissions:
      read: [admin, member]
      create: [admin, member]
  - id: 2
    name: quotes
    fields:
      - { id: 1, name: customer, type: single-line-text }
      - { id: 2, name: author, type: created-by }
    permissions:
      read: [admin, member]
      create: [admin]
automations:
  - name: file-note
    trigger: { type: webhook, method: POST }
    actions:
      - name: writeNote
        type: record
        operator: create
        props:
          table: notes
          data: { text: '{{trigger.data.body.text}}' }
  - name: file-quote
    trigger: { type: webhook, method: POST }
    actions:
      - name: writeQuote
        type: record
        operator: create
        props:
          table: quotes
          data: { customer: '{{trigger.data.body.customer}}' }
  - name: export-notes
    trigger: { type: manual, label: Export notes, requiredRole: admin }
    actions:
      - name: writeNote
        type: record
        operator: create
        props:
          table: notes
          data: { text: exported }
`

/** The desk's accounts: a member, an admin, and a banned member. */
const DESK_ACCOUNTS = [
  { id: 'usr_maya', name: 'Maya Laurent', email: 'maya@studio.example', role: 'member', banned: 0 },
  { id: 'usr_ines', name: 'Ines Moreau', email: 'ines@studio.example', role: 'admin', banned: 0 },
  { id: 'usr_theo', name: 'Theo Lemaire', email: 'theo@studio.example', role: 'member', banned: 1 },
] as const

/**
 * Write the desk config, migrate its database with one test run, then open the
 * desk's accounts in it. Answers the config path.
 */
async function openDesk(ws: Workspace): Promise<string> {
  const config = await ws.configFile('desk.yaml', DESK_APP)
  const input = await ws.inputFile('migrate.json', { trigger: { body: { text: 'opening' } } })
  const migrated = await automationsTest(ws, ['file-note', config, '--input', input])
  expect(migrated.exitCode, `${migrated.stdout}\n${migrated.stderr}`).toBe(0)
  for (const account of DESK_ACCOUNTS) {
    await ws.db.executeQuery(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at, role, banned)
       VALUES (?, ?, ?, 1, 1759680000000, 1759680000000, ?, ?)`,
      [account.id, account.name, account.email, account.role, account.banned]
    )
  }
  return config
}

/** Every row of a desk table as `text:author`, oldest first. */
const rowsOf = async (ws: Workspace, table: 'notes' | 'quotes'): Promise<readonly string[]> => {
  const column = table === 'notes' ? 'text' : 'customer'
  const result = await ws.db.executeQuery(`SELECT ${column} AS v, author FROM ${table} ORDER BY id`)
  return result.rows.map((row: { v: string; author: string }) => `${row.v}:${row.author}`)
}

/** -008: as a member, a permitted write is hers, a forbidden one writes nothing. */
const expectWritesJudgedAsMember = async (ws: Workspace, config: string): Promise<void> => {
  const note = await ws.inputFile('note.json', {
    trigger: { body: { text: 'Call Atelier Dumas' } },
  })
  const asMaya = await automationsTest(ws, [
    'file-note',
    config,
    '--input',
    note,
    '--as',
    'maya@studio.example',
  ])
  expect(asMaya.exitCode, `${asMaya.stdout}\n${asMaya.stderr}`).toBe(0)
  expect((await rowsOf(ws, 'notes')).at(-1)).toBe('Call Atelier Dumas:usr_maya')

  const quote = await ws.inputFile('quote.json', {
    trigger: { body: { customer: 'Maison Vidal' } },
  })
  const refused = await automationsTest(ws, [
    'file-quote',
    config,
    '--input',
    quote,
    '--as',
    'maya@studio.example',
    '--json',
  ])
  expect(refused.exitCode).toBe(1)
  expect(printedJson(refused.stdout)).toMatchObject({
    status: 'failed',
    error: 'Resource not found',
  })
  expect(await rowsOf(ws, 'quotes')).toEqual([])

  // Control: without --as, the same quote step writes (as the system)
  const asSystem = await automationsTest(ws, ['file-quote', config, '--input', quote])
  expect(asSystem.exitCode, `${asSystem.stdout}\n${asSystem.stderr}`).toBe(0)
  expect(await rowsOf(ws, 'quotes')).toHaveLength(1)
}

// ── Testing in one organisation (`--organization`, -013) ───────────────────────

const writingInvoice = (customer: string, organization?: string) => ({
  name: 'write',
  type: 'record' as const,
  operator: 'create' as const,
  props: {
    table: 'invoices',
    data: { customer },
    ...(organization === undefined ? {} : { organization }),
  },
})

/** Studios sharing one desk: one automation of a member, one of the owner, one of the operator. */
const SHARED_DESK_APP: AppEncoded = {
  name: 'shared-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }], organizations: {} },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [{ id: 1, name: 'customer', type: 'single-line-text' }],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
  automations: [
    {
      name: 'file-invoice',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [writingInvoice('{{trigger.data.body.customer}}')],
    },
    {
      name: 'close-the-books',
      trigger: { type: 'manual', label: 'Close the books', requiredRole: 'organization:owner' },
      actions: [writingInvoice('The books, closed')],
    },
    {
      name: 'bill-the-studio',
      organizations: 'all',
      trigger: { type: 'manual', label: 'Bill a studio', requiredRole: 'admin' },
      actions: [writingInvoice('A month of the desk', '{{trigger.organization}}')],
    },
  ],
}

/** -013: a test run works in the organisation it is given, and says when it lacks one. */
const expectTestsInOneOrganization = async (scene: TenantScene, dir: string): Promise<void> => {
  const { memberA, ownerA } = scene.people
  const { a, b } = scene.organizations
  const config = join(dir, 'desk.json')
  const input = join(dir, 'invoice.json')
  await writeFile(config, JSON.stringify(SHARED_DESK_APP), 'utf-8')
  await writeFile(input, JSON.stringify({ trigger: { body: { customer: 'Atelier Dumas' } } }))
  const tested = async (automation: string, ...args: readonly string[]) => {
    const { exitCode, stdout, stderr } = await captureCliCommand(
      'automations',
      ['test', automation, config, ...args],
      { env: { ...installEnvOf(scene.server), AUTH_SECRET }, timeout: 90_000 }
    )
    return { exitCode, stdout, output: `${stdout}\n${stderr}` }
  }
  const filed = async ({ id }: typeof a) =>
    (await scene.rows('invoices', { organization_id: id })).map(({ customer }) => String(customer))
  const runs = async () => (await scene.rows('system.automation_runs')).length

  // Without the option, what needs an organisation is refused, naming it.
  for (const automation of ['file-invoice', 'close-the-books']) {
    const lacking = await tested(automation, '--input', input, '--as', ownerA.email)
    expect(lacking.exitCode, lacking.output).toBe(1)
    expect(lacking.output, automation).toContain('--organization')
  }
  expect(await runs(), 'nothing was run').toBe(0)
  expect(await scene.rows('invoices')).toEqual([])

  // A member files her invoice there; the account must belong to the one named.
  const inHers = ['--input', input, '--organization', a.id, '--json']
  const hers = await tested('file-invoice', ...inHers, '--as', memberA.email)
  expect(hers.exitCode, hers.output).toBe(0)
  expect(await filed(a)).toEqual(['Atelier Dumas'])
  const stranger = await tested(
    'file-invoice',
    ...['--input', input, '--organization', b.id, '--as', memberA.email]
  )
  expect(stranger.exitCode, stranger.output).toBe(1)
  expect(await filed(b)).toEqual([])

  // A trigger asking for the owner admits her, and refuses a member.
  const member = await tested('close-the-books', ...inHers, '--as', memberA.email)
  expect(member.exitCode, member.output).toBe(1)
  const owner = await tested('close-the-books', ...inHers, '--as', ownerA.email)
  expect(owner.exitCode, owner.output).toBe(0)
  expect(await filed(a)).toEqual(['Atelier Dumas', 'The books, closed'])

  // One serving them all is told which, and an earlier run says where it worked.
  const billed = await tested('bill-the-studio', '--input', input, '--organization', b.id)
  expect(billed.exitCode, billed.output).toBe(0)
  expect(await filed(b)).toEqual(['A month of the desk'])
  const again = await tested(
    'file-invoice',
    '--from-run',
    String(printedJson(hers.stdout)['runId'])
  )
  expect(again.exitCode, again.output).toBe(0)
  expect(await filed(a)).toEqual(['Atelier Dumas', 'The books, closed', 'Atelier Dumas'])
}

// ── A step bound to a connection (-012) ─────────────────────────────────────────

/**
 * The sales desk's deal announcement, as `action-auth.spec.ts` builds it: a
 * chat service reached through a `bearer` connection whose token is read from
 * a variable the operator may not have set yet.
 */
const salesDeskApp = (apiRoot: string): string => `name: sales-desk
auth:
  strategies:
    - type: emailAndPassword
env:
  - key: SALES_DESK_CHAT_TOKEN
    description: Bot token for the deal announcements. Optional.
    required: false
connections:
  - name: team-chat
    type: bearer
    props:
      token: $env.SALES_DESK_CHAT_TOKEN
    baseUrl: ${apiRoot}
    operations:
      - name: post-message
        method: POST
        path: /chat.postMessage
        params:
          channel: { in: body, type: string, required: true }
          text: { in: body, type: string }
automations:
  - name: announce-deal
    trigger: { type: webhook, method: POST }
    actions:
      - name: announce
        type: connection
        operator: call
        props:
          connection: team-chat
          operation: post-message
          params:
            channel: sales
            text: 'New deal: Harbour Logistics renewal'
`

test.describe('US-CLI-COMMANDS-AUTOMATIONS: sovrium automations test runs an automation or one step on chosen data', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-AUTOMATIONS-001: without a server, automations test runs the whole automation on the trigger data of an input file, with its side effects, records a run whose trigger name is test, prints each step and the run status, and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio's config and database, no server running
      const ws = await studioWorkspace()
      try {
        // WHEN: the developer runs the invoice automation on Atelier Dumas's order
        // THEN: it invoices her, prints each step and its status, and records a test run
        await expectWholeRunFromInput(ws)
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-AUTOMATIONS-002: with --step and --from-run, the command runs that one step on the outputs the earlier run recorded, records a test run holding that step alone, and leaves the steps before and after it unrun',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an earlier run of the invoice automation, which invoiced Atelier Dumas
      const ws = await studioWorkspace()
      try {
        const earlier = await firstRun(ws)

        // WHEN: the developer runs recordInvoice alone on what that run carried
        // THEN: it writes the invoice again from the recorded total, and only that step ran
        await expectStepFromRun(ws, earlier)
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-AUTOMATIONS-003: with --step and --input, the step runs on the trigger data and the earlier steps outputs pinned in the file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio, and a file pinning Maison Vidal's order and a total of 30
      const ws = await studioWorkspace()
      try {
        // WHEN: the developer runs recordInvoice alone on the pinned data
        // THEN: the invoice is written for Maison Vidal at the pinned total
        await expectStepFromPinnedInput(ws)
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-AUTOMATIONS-004: an unknown automation or step, a step nested in a loop, both or neither data flags, and a run id that names no run or a run of another automation each exit 1, naming what was wrong, and run and record nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio with one earlier run of each of two automations
      const ws = await studioWorkspace()
      try {
        const invoiceRun = await firstRun(ws)
        const lightRun = await firstRun(ws, 'invoice-light')
        const input = await ws.inputFile('refusal.json', { trigger: ACME_TRIGGER })

        // WHEN: the developer names an automation the config does not declare
        // THEN: it is refused, named, and the declared ones listed
        await expectRefused(
          ws,
          ['invoice-supplier', ws.configPath, '--input', input],
          "'invoice-supplier'",
          'invoice-customer'
        )

        // AND: a step the automation lacks is named, and its steps listed
        await expectRefused(
          ws,
          ['invoice-customer', ws.configPath, '--step', 'sendReminder', '--input', input],
          "'sendReminder'",
          'recordInvoice'
        )

        // AND: a step inside a loop is refused, naming the loop around it
        await expectRefused(
          ws,
          ['invoice-customer', ws.configPath, '--step', 'noteLine', '--input', input],
          "'noteLine'",
          "'eachLine'"
        )

        // AND: both data flags, or neither, are refused, naming them
        await expectRefused(
          ws,
          ['invoice-customer', ws.configPath, '--from-run', invoiceRun, '--input', input],
          '--from-run',
          '--input'
        )
        await expectRefused(ws, ['invoice-customer', ws.configPath], '--from-run', '--input')

        // AND: a run id that names no run, and one of another automation, are refused alike
        const unknownRun = '00000000-0000-4000-8000-000000000000'
        await expectRefused(
          ws,
          ['invoice-customer', ws.configPath, '--step', 'recordInvoice', '--from-run', unknownRun],
          unknownRun
        )
        await expectRefused(
          ws,
          ['invoice-customer', ws.configPath, '--step', 'recordInvoice', '--from-run', lightRun],
          lightRun
        )
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-AUTOMATIONS-005: a run that has not ended, a run whose history kept no data, and a step reading an earlier step the run never recorded are each refused with exit 1 and the reason, and run nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a sign-off run still waiting for finance, a run of a minimal
      // trigger, a run of a confidential automation, and a run recorded before
      // the invoice step started reading a discount
      const ws = await studioWorkspace()
      try {
        const waiting = await firstRun(ws, 'invoice-signoff')
        expect((await recordedRuns(ws)).find((run) => run.id === waiting)?.status).toBe(
          'waiting-approval'
        )
        const light = await firstRun(ws, 'invoice-light')
        const confidential = await firstRun(ws, 'invoice-confidential')
        const beforeDiscount = await firstRun(ws)

        // WHEN: the developer re-runs a step of the run still waiting for finance
        // THEN: it is refused: the run has not ended
        await expectRefused(
          ws,
          ['invoice-signoff', ws.configPath, '--step', 'recordInvoice', '--from-run', waiting],
          'has not ended'
        )

        // AND: a run whose history kept no data is refused, pointing to --input
        await expectRefused(
          ws,
          ['invoice-light', ws.configPath, '--step', 'recordInvoice', '--from-run', light],
          'history',
          '--input'
        )
        await expectRefused(
          ws,
          [
            'invoice-confidential',
            ws.configPath,
            '--step',
            'recordInvoice',
            '--from-run',
            confidential,
          ],
          'confidential',
          '--input'
        )

        // AND: once the invoice step reads a discount step that run never had,
        // re-running it on that run is refused, naming the missing step
        const changed = await ws.configFile('app-with-discount.yaml', STUDIO_APP_WITH_DISCOUNT)
        await expectRefused(
          ws,
          ['invoice-customer', changed, '--step', 'recordInvoice', '--from-run', beforeDiscount],
          "'applyDiscount'"
        )
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-AUTOMATIONS-006: automations appears in sovrium --help',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN/WHEN: the global help is printed
      const { stdout, exitCode } = await captureCliCommand('--help', [])

      // THEN: the automations command is listed with its test verb
      expect(exitCode).toBe(0)
      expect(stdout).toMatch(/^\s+sovrium automations test <automation>/m)
    }
  )

  test(
    'CLI-COMMANDS-AUTOMATIONS-007: a run recorded while its automation was confidential is refused with --from-run naming confidential, after confidential was dropped from the config, and runs nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a run of the confidential invoice automation, which kept no data
      const ws = await studioWorkspace()
      try {
        const confidential = await firstRun(ws, 'invoice-confidential')

        // AND: the config no longer marks that automation confidential
        const forgetting = await ws.configFile(
          'app-forgetting-confidential.yaml',
          STUDIO_APP_FORGETTING_CONFIDENTIAL
        )
        expect(forgetting).not.toBe(ws.configPath)

        // WHEN: the developer re-runs its invoice step on that earlier run
        // THEN: it is refused, naming why and pointing to --input: the run
        // remembers it was confidential, whatever the config says now
        await expectRefused(
          ws,
          [
            'invoice-confidential',
            forgetting,
            '--step',
            'recordInvoice',
            '--from-run',
            confidential,
          ],
          'confidential',
          '--input'
        )

        // AND: re-running the whole automation on that run is refused alike,
        // rather than run on the trigger data it never kept
        await expectRefused(
          ws,
          ['invoice-confidential', forgetting, '--from-run', confidential],
          'confidential',
          '--input'
        )
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-AUTOMATIONS-008: With `--as` a member, a record step on a table she may create in writes a row attributed to her, while a step on a table only admins may create in fails `Resource not found` and writes nothing; without `--as` the same step writes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio's front desk with a member, an admin and a banned member
      const ws = await studioWorkspace()
      try {
        const config = await openDesk(ws)

        // WHEN: Maya tests the note and the quote as herself, then the quote without --as
        // THEN: her note is hers, the admin-only quote is refused, and the quote without --as writes
        await expectWritesJudgedAsMember(ws, config)
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-AUTOMATIONS-009: With `--as`, the test run records her account as its starter, and `--step` with `--from-run` runs that step as her, judged by her permissions',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the desk, and an earlier test run filing a quote as the system
      const ws = await studioWorkspace()
      try {
        const config = await openDesk(ws)
        const quote = await ws.inputFile('quote.json', {
          trigger: { body: { customer: 'Maison Vidal' } },
        })
        const earlier = printedJson(
          (await automationsTest(ws, ['file-quote', config, '--input', quote, '--json'])).stdout
        )

        // WHEN: Ines, an admin, runs a note as herself
        const note = await ws.inputFile('note.json', {
          trigger: { body: { text: 'Send the plans' } },
        })
        const asInes = printedJson(
          (
            await automationsTest(ws, [
              'file-note',
              config,
              '--input',
              note,
              '--as',
              'ines@studio.example',
              '--json',
            ])
          ).stdout
        )

        // THEN: the test run names her as its starter
        const starter = await ws.db.executeQuery(
          'SELECT triggered_by_user_id AS starter FROM system_automation_runs WHERE id = ?',
          [String(asInes['runId'])]
        )
        expect(starter.rows[0]?.starter).toBe('usr_ines')

        // WHEN: Maya re-runs the earlier quote step alone, as herself
        const replay = await automationsTest(ws, [
          'file-quote',
          config,
          '--step',
          'writeQuote',
          '--from-run',
          String(earlier['runId']),
          '--as',
          'maya@studio.example',
          '--json',
        ])

        // THEN: it is judged as hers and refused, and no second quote is written
        expect(replay.exitCode).toBe(1)
        expect(printedJson(replay.stdout)).toMatchObject({
          status: 'failed',
          error: 'Resource not found',
        })
        expect(await rowsOf(ws, 'quotes')).toHaveLength(1)
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-AUTOMATIONS-010: `--as` an address no account holds, and `--as` a banned account, each exit 1 with the same message and run and record nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the desk, after its opening run
      const ws = await studioWorkspace()
      try {
        const config = await openDesk(ws)
        const note = await ws.inputFile('note.json', { trigger: { body: { text: 'Order oak' } } })
        const runsBefore = (await recordedRuns(ws)).length

        // WHEN: the test is run as nobody, then as the banned Theo
        const nobody = await automationsTest(ws, [
          'file-note',
          config,
          '--input',
          note,
          '--as',
          'ghost@studio.example',
        ])
        const banned = await automationsTest(ws, [
          'file-note',
          config,
          '--input',
          note,
          '--as',
          'theo@studio.example',
        ])

        // THEN: both exit 1 with the same message, naming the address given
        expect(nobody.exitCode).toBe(1)
        expect(banned.exitCode).toBe(1)
        expect(`${nobody.stdout}\n${nobody.stderr}`).toContain(
          "No active account holds 'ghost@studio.example'."
        )
        expect(`${banned.stdout}\n${banned.stderr}`).toContain(
          "No active account holds 'theo@studio.example'."
        )

        // AND: nothing ran and nothing was recorded
        expect((await rowsOf(ws, 'notes')).filter((row) => row.startsWith('Order oak'))).toEqual([])
        expect(await recordedRuns(ws)).toHaveLength(runsBefore)
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-AUTOMATIONS-011: On a manual trigger whose `requiredRole` is admin, `--as` a member exits 1 naming the role and runs nothing, while `--as` an admin runs',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the desk and its admin-only export
      const ws = await studioWorkspace()
      try {
        const config = await openDesk(ws)
        const input = await ws.inputFile('export.json', { trigger: { body: {} } })

        // WHEN: Maya, a member, tests the export as herself
        const asMaya = await automationsTest(ws, [
          'export-notes',
          config,
          '--input',
          input,
          '--as',
          'maya@studio.example',
        ])

        // THEN: it is refused naming the role, and nothing was exported
        expect(asMaya.exitCode).toBe(1)
        expect(`${asMaya.stdout}\n${asMaya.stderr}`).toContain('admin')
        expect((await rowsOf(ws, 'notes')).filter((row) => row.startsWith('exported'))).toEqual([])

        // WHEN: Ines, an admin, tests it
        const asInes = await automationsTest(ws, [
          'export-notes',
          config,
          '--input',
          input,
          '--as',
          'ines@studio.example',
        ])

        // THEN: it runs, and the export is hers
        expect(asInes.exitCode, `${asInes.stdout}\n${asInes.stderr}`).toBe(0)
        expect((await rowsOf(ws, 'notes')).at(-1)).toBe('exported:usr_ines')
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    "CLI-COMMANDS-AUTOMATIONS-012: On a database no server has started on, a step bound to a `bearer` connection whose token variable is unset makes the test run end `skipped`, naming the connection and the variable, and sends no request; with the variable set, the request goes to the connection's `baseUrl` carrying `Authorization: Bearer <token>`",
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      // GIVEN: the sales desk's deal announcement, through the team-chat
      // connection, on a fresh SQLite file no server has ever started on
      const ws = await studioWorkspace()
      try {
        const apiRoot = mockServer.getApiUrl('').replace(/\/$/, '')
        const config = await ws.configFile('sales-desk.yaml', salesDeskApp(apiRoot))
        const input = await ws.inputFile('deal.json', { trigger: {} })
        // The chat service is a loopback double: let the run reach it.
        const env = { ...ws.env, SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' }

        // WHEN: the announcement is tested before the chat token is set
        const unset = await captureCliCommand(
          'automations',
          ['test', 'announce-deal', config, '--input', input, '--json'],
          { env, timeout: 90_000 }
        )

        // THEN: the run is skipped, as a server skips it, and the command exits 0
        const unsetOut = `${unset.stdout}\n${unset.stderr}`
        expect(unset.exitCode, unsetOut).toBe(0)
        const skipped = printedJson(unset.stdout)
        expect(skipped['status'], unsetOut).toBe('skipped')

        // AND: its reason names the connection and the variable to set, not a
        // missing connection
        const reason = String(skipped['error'])
        expect(reason).toContain('team-chat')
        expect(reason).toContain('SALES_DESK_CHAT_TOKEN')
        expect(reason).not.toContain('not found')
        expect((await recordedRuns(ws)).map((run) => [run.automation, run.status])).toEqual([
          ['announce-deal', 'skipped'],
        ])

        // AND: no request left for the chat service, without a token or otherwise
        const beforeToken = await mockServer.getApiRequests()
        expect(beforeToken.some((r) => r.path.endsWith('/chat.postMessage'))).toBe(false)

        // WHEN: the operator sets the token and tests the announcement again
        const configured = await captureCliCommand(
          'automations',
          ['test', 'announce-deal', config, '--input', input, '--json'],
          { env: { ...env, SALES_DESK_CHAT_TOKEN: 'xoxb-harbour-7731' }, timeout: 90_000 }
        )

        // THEN: the run completes
        const configuredOut = `${configured.stdout}\n${configured.stderr}`
        expect(configured.exitCode, configuredOut).toBe(0)
        expect(printedJson(configured.stdout)['status'], configuredOut).toBe('completed')

        // AND: the request went to the connection's baseUrl with the token as a bearer
        const sent = await mockServer.waitForApiRequest((r) => r.path.endsWith('/chat.postMessage'))
        expect(sent.path).toBe(`${new URL(apiRoot).pathname}/chat.postMessage`)
        expect(sent.headers['authorization']).toBe('Bearer xoxb-harbour-7731')
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-AUTOMATIONS-013: With `--organization`, a test run works in that organisation, as an account that belongs to it; without it, an automation that needs one exits 1 naming the option and runs nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startTenantApp }) => {
      // GIVEN: a desk two studios share, with a member and an owner in the first
      const scene = await startTenantApp(SHARED_DESK_APP, {
        people: ['ownerA', 'memberA'],
      })
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-automations-organisation-'))
      try {
        // WHEN: its automations are tested without an organisation, in hers, then in another
        // THEN: each write lands in the one named, and what lacks one is refused before it runs
        await expectTestsInOneOrganization(scene, dir)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-AUTOMATIONS-REGRESSION: a developer tests an invoice automation and one of its steps from the shell',
    { tag: ['@regression', '@domain:cli'] },
    async ({ mockServer, startTenantApp }) => {
      const ws = await studioWorkspace()
      try {
        let earlier = ''

        await test.step('CLI-COMMANDS-AUTOMATIONS-001: the whole automation runs on an input file', async () => {
          earlier = await expectWholeRunFromInput(ws)
        })

        await test.step('CLI-COMMANDS-AUTOMATIONS-002: one step runs alone on an earlier run', async () => {
          await expectStepFromRun(ws, earlier)
        })

        await test.step('CLI-COMMANDS-AUTOMATIONS-003: one step runs alone on pinned data', async () => {
          await expectStepFromPinnedInput(ws)
        })

        await test.step('CLI-COMMANDS-AUTOMATIONS-004: an unknown step is refused and runs nothing', async () => {
          const input = await ws.inputFile('regression.json', { trigger: ACME_TRIGGER })
          await expectRefused(
            ws,
            ['invoice-customer', ws.configPath, '--step', 'sendReminder', '--input', input],
            "'sendReminder'"
          )
        })

        await test.step('CLI-COMMANDS-AUTOMATIONS-005: a step reading a step the run never had is refused', async () => {
          const changed = await ws.configFile('app-with-discount.yaml', STUDIO_APP_WITH_DISCOUNT)
          await expectRefused(
            ws,
            ['invoice-customer', changed, '--step', 'recordInvoice', '--from-run', earlier],
            "'applyDiscount'"
          )
        })

        await test.step('CLI-COMMANDS-AUTOMATIONS-006: automations is listed in the help', async () => {
          const { stdout } = await captureCliCommand('--help', [])
          expect(stdout).toMatch(/^\s+sovrium automations test <automation>/m)
        })

        await test.step('CLI-COMMANDS-AUTOMATIONS-007: a run recorded confidential is refused after the config drops the mark', async () => {
          const confidential = await firstRun(ws, 'invoice-confidential')
          const forgetting = await ws.configFile(
            'app-forgetting-confidential.yaml',
            STUDIO_APP_FORGETTING_CONFIDENTIAL
          )
          await expectRefused(
            ws,
            ['invoice-confidential', forgetting, '--from-run', confidential],
            'confidential',
            '--input'
          )
        })

        // The front desk, opened once in a workspace of its own, serves -008 … -011:
        // its tables would clash with the studio's.
        const deskWs = await studioWorkspace()
        try {
          let desk = ''

          await test.step('CLI-COMMANDS-AUTOMATIONS-008: --as a member writes as her, and is refused what she may not do', async () => {
            desk = await openDesk(deskWs)
            await expectWritesJudgedAsMember(deskWs, desk)
          })

          await test.step('CLI-COMMANDS-AUTOMATIONS-009: --as records her as the starter of the test run', async () => {
            const note = await deskWs.inputFile('note.json', {
              trigger: { body: { text: 'Send the plans' } },
            })
            const asInes = printedJson(
              (
                await automationsTest(deskWs, [
                  ...['file-note', desk, '--input', note],
                  ...['--as', 'ines@studio.example', '--json'],
                ])
              ).stdout
            )
            const starter = await deskWs.db.executeQuery(
              'SELECT triggered_by_user_id AS starter FROM system_automation_runs WHERE id = ?',
              [String(asInes['runId'])]
            )
            expect(starter.rows[0]?.starter).toBe('usr_ines')
          })

          await test.step('CLI-COMMANDS-AUTOMATIONS-010: --as an unknown or a banned account exits 1 and runs nothing', async () => {
            const note = await deskWs.inputFile('oak.json', {
              trigger: { body: { text: 'Order oak' } },
            })
            const runsBefore = (await recordedRuns(deskWs)).length
            for (const address of ['ghost@studio.example', 'theo@studio.example']) {
              const refused = await automationsTest(deskWs, [
                ...['file-note', desk, '--input', note, '--as', address],
              ])
              expect(refused.exitCode).toBe(1)
              expect(`${refused.stdout}\n${refused.stderr}`).toContain(
                `No active account holds '${address}'.`
              )
            }
            expect(await recordedRuns(deskWs)).toHaveLength(runsBefore)
          })

          await test.step("CLI-COMMANDS-AUTOMATIONS-011: a manual trigger's required role refuses a member and admits an admin", async () => {
            const input = await deskWs.inputFile('export.json', { trigger: { body: {} } })
            const asMaya = await automationsTest(deskWs, [
              ...['export-notes', desk, '--input', input, '--as', 'maya@studio.example'],
            ])
            expect(asMaya.exitCode).toBe(1)
            expect(`${asMaya.stdout}\n${asMaya.stderr}`).toContain('admin')
            const asInes = await automationsTest(deskWs, [
              ...['export-notes', desk, '--input', input, '--as', 'ines@studio.example'],
            ])
            expect(asInes.exitCode, `${asInes.stdout}\n${asInes.stderr}`).toBe(0)
            expect((await rowsOf(deskWs, 'notes')).at(-1)).toBe('exported:usr_ines')
          })
        } finally {
          await deskWs.dispose()
        }

        // The sales desk, in a workspace of its own: a fresh SQLite file no server
        // has ever started on, for -012.
        const salesWs = await studioWorkspace()
        try {
          await test.step('CLI-COMMANDS-AUTOMATIONS-012: a bearer-bound step skips while its token is unset, then sends the bearer once it is set', async () => {
            const apiRoot = mockServer.getApiUrl('').replace(/\/$/, '')
            const config = await salesWs.configFile('sales-desk.yaml', salesDeskApp(apiRoot))
            const input = await salesWs.inputFile('deal.json', { trigger: {} })
            const env = { ...salesWs.env, SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' }
            const args = ['test', 'announce-deal', config, '--input', input, '--json']

            const unset = await captureCliCommand('automations', args, { env, timeout: 90_000 })
            const unsetOut = `${unset.stdout}\n${unset.stderr}`
            expect(unset.exitCode, unsetOut).toBe(0)
            const skipped = printedJson(unset.stdout)
            expect(skipped['status'], unsetOut).toBe('skipped')
            const reason = String(skipped['error'])
            expect(reason).toContain('team-chat')
            expect(reason).toContain('SALES_DESK_CHAT_TOKEN')
            expect(reason).not.toContain('not found')
            expect(
              (await recordedRuns(salesWs)).map((run) => [run.automation, run.status])
            ).toEqual([['announce-deal', 'skipped']])
            expect(
              (await mockServer.getApiRequests()).some((r) => r.path.endsWith('/chat.postMessage'))
            ).toBe(false)

            const configured = await captureCliCommand('automations', args, {
              env: { ...env, SALES_DESK_CHAT_TOKEN: 'xoxb-harbour-7731' },
              timeout: 90_000,
            })
            const configuredOut = `${configured.stdout}\n${configured.stderr}`
            expect(configured.exitCode, configuredOut).toBe(0)
            expect(printedJson(configured.stdout)['status'], configuredOut).toBe('completed')
            const sent = await mockServer.waitForApiRequest((r) =>
              r.path.endsWith('/chat.postMessage')
            )
            expect(sent.path).toBe(`${new URL(apiRoot).pathname}/chat.postMessage`)
            expect(sent.headers['authorization']).toBe('Bearer xoxb-harbour-7731')
          })
        } finally {
          await salesWs.dispose()
        }

        await test.step('CLI-COMMANDS-AUTOMATIONS-013: a test run works in the organisation it is given, and is refused without one it needs', async () => {
          const scene = await startTenantApp(SHARED_DESK_APP, {
            people: ['ownerA', 'memberA'],
          })
          await expectTestsInOneOrganization(scene, dirname(ws.configPath))
        })
      } finally {
        await ws.dispose()
      }
    }
  )
})
