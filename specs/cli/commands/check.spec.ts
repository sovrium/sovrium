/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for `sovrium check <path> --as <who>`: who can see and change what, proved
 *
 * Source: docs/user-stories/as-developer/cli/commands/check.md (US-CLI-COMMANDS-CHECK)
 * Answer contract: src/domain/models/api/tables/access-check.ts
 *
 * Each criterion is asserted twice: what the verb answers from the configuration, and
 * what that same person's own requests to the running app receive. The two must agree,
 * or the answer is not proof.
 *
 * Every fixture below is a valid configuration for `sovrium validate`.
 */

test.use({ serverMode: 'inprocess' })

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A boatyard: its crew with an admin-only salary, invoices members only read, an admin-only payroll, clients anyone sees, bookings the business calls jobs. */
const CREW_YAML = `# Harbour: the crew, payroll, invoices and clients of a small boatyard.
name: harbour
version: 1.0.0
description: The crew, payroll, invoices and clients of a small boatyard
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: manager
      level: 60
tables:
  - id: 1
    name: employees
    label: Employee
    labelPlural: Employees
    fields:
      - { id: 1, name: full_name, label: Full name, type: single-line-text, required: true }
      - { id: 2, name: job_title, label: Job title, type: single-line-text }
      - { id: 3, name: salary, label: Salary, type: currency, currency: EUR }
    permissions:
      read: authenticated
      create: [admin]
      update: [admin]
      delete: [admin]
      fields:
        - { field: salary, read: [admin], write: [admin] }
  - id: 2
    name: invoices
    label: Invoice
    labelPlural: Invoices
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text, required: true }
      - { id: 2, name: amount, label: Amount, type: currency, currency: EUR }
    permissions:
      read: authenticated
      create: [admin]
      update: [admin]
      delete: [admin]
  - id: 3
    name: payroll_runs
    label: Payroll run
    labelPlural: Payroll runs
    fields:
      - { id: 1, name: period, label: Period, type: single-line-text, required: true }
    permissions:
      read: [admin]
      create: [admin]
      update: [admin]
      delete: [admin]
  - id: 4
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
    permissions:
      read: all
      create: authenticated
      update: authenticated
      delete: [admin]
  - id: 5
    name: bookings
    label: Booking
    labelPlural: Bookings
    fields:
      - { id: 1, name: boat, label: Boat, type: single-line-text, required: true }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
glossary:
  - term: Job
    meaning: A booking of a boat for repairs
    table: bookings
`

/** What each kind of thing of the crew app shows, by the stored name a request uses. */
const CREW_TABLES = {
  employees: {
    shown: 'Employees',
    details: { full_name: 'Full name', job_title: 'Job title', salary: 'Salary' },
  },
  invoices: { shown: 'Invoices', details: { reference: 'Reference', amount: 'Amount' } },
  payroll_runs: { shown: 'Payroll runs', details: { period: 'Period' } },
  clients: { shown: 'Clients', details: { company: 'Company' } },
  bookings: { shown: 'Bookings', details: { boat: 'Boat' } },
} as const

type CrewTable = keyof typeof CREW_TABLES

/** The same boatyard's room bookings, in an app nobody signs in to: rooms open to anyone. */
const OPEN_YAML = `# Harbour: the room bookings of a boatyard, read on the owner's machine.
name: harbour
version: 1.0.0
description: Room bookings of a boatyard nobody signs in to
tables:
  - id: 1
    name: bookings
    label: Booking
    labelPlural: Bookings
    fields:
      - { id: 1, name: boat, label: Boat, type: single-line-text, required: true }
  - id: 2
    name: rooms
    label: Room
    labelPlural: Rooms
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
    permissions:
      read: all
`

/** The twenty kinds of thing a busy boatyard tracks, each with five details only admins read. */
const YARD_THINGS = [
  'boats',
  'moorings',
  'engines',
  'sails',
  'repairs',
  'parts',
  'suppliers',
  'orders',
  'deliveries',
  'quotes',
  'inspections',
  'insurers',
  'claims',
  'berths',
  'fuel_logs',
  'crew_shifts',
  'trainings',
  'certificates',
  'tools',
  'storage_units',
] as const

const ADMIN_ONLY_DETAILS = [
  'Purchase price paid to the supplier',
  'Margin agreed with the owner',
  'Internal notes from the yard manager',
  'Insurance excess for this item',
  'Account code in the bookkeeping',
] as const

/** A boatyard app with all twenty kinds of thing: its answer cannot fit 4,096 bytes whole. */
const yardYaml = (): string => {
  const detailLines = ADMIN_ONLY_DETAILS.map(
    (label, index) =>
      `      - { id: ${index + 2}, name: detail_${index + 1}, label: ${label}, type: single-line-text }`
  ).join('\n')
  const fieldRules = ADMIN_ONLY_DETAILS.map(
    (_, index) => `        - { field: detail_${index + 1}, read: [admin], write: [admin] }`
  ).join('\n')
  const tables = YARD_THINGS.map(
    (name, index) => `  - id: ${index + 1}
    name: ${name}
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
${detailLines}
    permissions:
      read: authenticated
      create: [admin]
      update: [admin]
      delete: [admin]
      fields:
${fieldRules}`
  ).join('\n')
  return `name: harbour
version: 1.0.0
description: Everything a busy boatyard tracks
auth:
  strategies:
    - type: emailAndPassword
tables:
${tables}
`
}

const SUMMARY_MAX_BYTES = 500
const ANSWER_MAX_BYTES = 4096

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

interface AnsweredTable {
  readonly name: string
  readonly hidden: boolean
  readonly read: boolean
  readonly create: boolean
  readonly update: boolean
  readonly delete: boolean
  readonly someRecords?: string
  readonly hiddenDetails: readonly string[]
  readonly readOnlyDetails: readonly string[]
  readonly because: readonly string[]
}

interface Answer {
  readonly as: string
  readonly summary: string
  readonly tables: readonly AnsweredTable[]
  readonly total: number
}

interface ServerPermissions {
  readonly table: {
    readonly read: boolean
    readonly create: boolean
    readonly update: boolean
    readonly delete: boolean
  }
  readonly fields: Readonly<Record<string, { readonly read: boolean; readonly write: boolean }>>
}

const utf8Bytes = (text: string): number => Buffer.byteLength(text, 'utf-8')

async function makeProject(yaml: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-check-'))
  await writeFile(join(root, 'app.yaml'), yaml, 'utf-8')
  return root
}

const configOf = (root: string): string => join(root, 'app.yaml')

/** `sovrium check <config> <args>`, as a model with a shell runs it. */
async function runCheck(root: string, args: readonly string[]) {
  const run = await captureCliCommand('check', [configOf(root), ...args])
  return { ...run, text: `${run.stdout}\n${run.stderr}` }
}

/** `sovrium check <config> <args> --json`, read as its one answer. */
async function checkJson(
  root: string,
  args: readonly string[]
): Promise<{ answer: Answer; raw: string }> {
  const run = await runCheck(root, [...args, '--json'])
  expect(run.exitCode, `check answered with a refusal.\n${run.text}`).toBe(0)
  const raw = run.stdout.trim()
  let answer: Answer
  try {
    answer = JSON.parse(raw) as Answer
  } catch {
    throw new Error(`check --json did not print one JSON answer.\n${run.text}`)
  }
  return { answer, raw }
}

const tableNamed = (answer: Answer, shown: string): AnsweredTable => {
  const found = answer.tables.find((table) => table.name === shown)
  expect(
    found,
    `no "${shown}" in ${JSON.stringify(answer.tables.map((t) => t.name))}`
  ).toBeDefined()
  return found as AnsweredTable
}

const bootFrom = (yaml: string): AppEncoded => Bun.YAML.parse(yaml) as AppEncoded

/** The answer's verdict on one crew table equals what the signed-in caller's own permissions request answers. */
async function expectAgreesWithServer(
  request: APIRequestContext,
  answer: Answer,
  stored: CrewTable
) {
  const { shown, details } = CREW_TABLES[stored]
  const answered = tableNamed(answer, shown)
  const response = await request.get(`/api/tables/${stored}/permissions`)
  if (answered.hidden) {
    // A hidden kind of thing is what the server calls not found (404, never 403)
    expect(response.status(), `${shown} is hidden in the answer`).toBe(404)
    return
  }
  expect(response.status(), `${shown} is visible in the answer`).toBe(200)
  const server = (await response.json()) as ServerPermissions
  expect({
    read: answered.read,
    create: answered.create,
    update: answered.update,
    delete: answered.delete,
  }).toEqual(server.table)
  const labelled = Object.entries(details) as ReadonlyArray<readonly [string, string]>
  const hiddenByServer = labelled
    .filter(([name]) => !(name in server.fields))
    .map(([, label]) => label)
  const readOnlyByServer = labelled
    .filter(([name]) => server.fields[name]?.write === false)
    .map(([, label]) => label)
  expect([...answered.hiddenDetails].sort()).toEqual([...hiddenByServer].sort())
  expect([...answered.readOnlyDetails].sort()).toEqual([...readOnlyByServer].sort())
}

/** An employee with a salary, recorded by an admin: the value a member must not receive. */
async function recordEmployeeAsAdmin(
  request: APIRequestContext,
  createAuthenticatedAdmin: (data?: { email?: string }) => Promise<unknown>
) {
  await createAuthenticatedAdmin({ email: 'yard-owner@harbour.test' })
  const created = await request.post('/api/tables/employees/records', {
    data: { fields: { full_name: 'Maëlle Guivarc’h', job_title: 'Rigger', salary: 41_250 } },
  })
  expect(created.status()).toBe(201)
}

// ---------------------------------------------------------------------------
// Specs
// ---------------------------------------------------------------------------

test.describe('US-CLI-COMMANDS-CHECK: Who can see what, proved as one person', () => {
  test(
    'CLI-CHECK-001: should say in one sentence that a member sees employees but not their salary',
    { tag: ['@spec', '@domain:cli'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: Employees every signed-in person may read, and a salary only admins may read
      const root = await makeProject(CREW_YAML)
      try {
        // WHEN: The assistant asks "can a member see salaries?"
        const { answer } = await checkJson(root, ['--as', 'member', '--about', 'salaries'])

        // THEN: One sentence answers it, within 500 bytes, about the employees and their salary
        expect(answer.as).toBe('member')
        expect(utf8Bytes(answer.summary)).toBeLessThanOrEqual(SUMMARY_MAX_BYTES)
        expect(answer.summary).toMatch(/employees/i)
        expect(answer.summary).toMatch(/salary/i)
        expect(answer.summary).toMatch(/\b(not|cannot|can't|hidden)\b/i)
        const employees = tableNamed(answer, 'Employees')
        expect(employees.read).toBe(true)
        expect(employees.hiddenDetails).toEqual(['Salary'])
        expect(answer.total).toBe(1)

        // THEN: The text form opens with that same sentence
        const text = await runCheck(root, ['--as', 'member', '--about', 'salaries'])
        expect(text.exitCode).toBe(0)
        expect(text.stdout.trim().split('\n')[0]).toBe(answer.summary)

        // THEN: A signed-in member's own read of the employees comes without the salary
        await startServerWithSchema(bootFrom(CREW_YAML))
        await recordEmployeeAsAdmin(request, createAuthenticatedAdmin)
        await signOut()
        await createAuthenticatedMember({ email: 'deckhand@harbour.test' })
        const read = await request.get('/api/tables/employees/records')
        expect(read.status()).toBe(200)
        const body = await read.text()
        // POSITIVE CONTROL: the member does receive the employee
        expect(body).toContain('Rigger')
        expect(body).not.toContain('41250')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-CHECK-002: should answer for each kind of thing exactly what a signed-in member is allowed',
    { tag: ['@spec', '@domain:cli'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Employees with an admin-only salary, invoices members only read, an admin-only payroll
      const root = await makeProject(CREW_YAML)
      try {
        // WHEN: The assistant checks the whole app as a member
        const { answer } = await checkJson(root, ['--as', 'member'])

        // THEN: Every kind of thing of the app is covered, each with its rule in words
        expect(answer.total).toBe(5)
        expect(answer.tables.map((table) => table.name).sort()).toEqual(
          Object.values(CREW_TABLES)
            .map((table) => table.shown)
            .sort()
        )
        const employees = tableNamed(answer, 'Employees')
        expect(employees.because.join(' ')).toMatch(/admin/i)
        expect(employees.because.join(' ')).toMatch(/salary/i)
        expect(tableNamed(answer, 'Invoices')).toMatchObject({
          read: true,
          create: false,
          update: false,
          delete: false,
        })

        // THEN: Each verdict is what a signed-in member's own permissions request answers
        await startServerWithSchema(bootFrom(CREW_YAML))
        await createAuthenticatedMember({ email: 'deckhand@harbour.test' })
        for (const stored of Object.keys(CREW_TABLES) as CrewTable[]) {
          await expectAgreesWithServer(request, answer, stored)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-CHECK-003: should answer a kind of thing only admins see as hidden from members, as not found',
    { tag: ['@spec', '@domain:cli'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: A payroll only admins may see
      const root = await makeProject(CREW_YAML)
      try {
        // WHEN: The assistant checks as a member
        const { answer } = await checkJson(root, ['--as', 'member'])

        // THEN: The payroll is hidden from members, and nothing about it can be done
        const payroll = tableNamed(answer, 'Payroll runs')
        expect(payroll).toMatchObject({
          hidden: true,
          read: false,
          create: false,
          update: false,
          delete: false,
        })
        expect(`${payroll.because.join(' ')} ${answer.summary}`).toMatch(/not found/i)

        // THEN: A signed-in member asking for the payroll is told it is not found
        await startServerWithSchema(bootFrom(CREW_YAML))
        await createAuthenticatedMember({ email: 'deckhand@harbour.test' })
        // POSITIVE CONTROL: the same member reads the invoices
        expect((await request.get('/api/tables/invoices/records')).status()).toBe(200)
        expect((await request.get('/api/tables/payroll_runs/records')).status()).toBe(404)
        expect((await request.get('/api/tables/payroll_runs/permissions')).status()).toBe(404)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-CHECK-004: should answer as anyone that clients are visible and invoices hidden',
    { tag: ['@spec', '@domain:cli'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Clients anyone may see and invoices only signed-in people may see
      const root = await makeProject(CREW_YAML)
      try {
        // WHEN: The assistant checks as a visitor who is not signed in
        const { answer } = await checkJson(root, ['--as', 'anyone'])

        // THEN: Clients are visible, invoices are hidden
        expect(answer.as).toBe('anyone')
        expect(tableNamed(answer, 'Clients')).toMatchObject({ hidden: false, read: true })
        expect(tableNamed(answer, 'Invoices')).toMatchObject({ hidden: true, read: false })

        // THEN: A visitor who is not signed in reads the clients
        await startServerWithSchema(bootFrom(CREW_YAML))
        expect((await request.get('/api/tables/clients/records')).status()).toBe(200)
        expect((await request.get('/api/tables/invoices/records')).status()).not.toBe(200)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-CHECK-005: should refuse a role the app does not have, naming the roles it has',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app with admin, member, viewer and manager roles
      const root = await makeProject(CREW_YAML)
      try {
        // POSITIVE CONTROL: checked as a manager, it answers
        expect((await runCheck(root, ['--as', 'manager'])).exitCode).toBe(0)

        // WHEN: The assistant checks as an accountant
        const run = await runCheck(root, ['--as', 'accountant'])

        // THEN: Refused, naming the roles the app has
        expect(run.exitCode).toBe(1)
        expect(run.text).toMatch(/accountant/i)
        for (const role of ['admin', 'member', 'viewer', 'manager']) {
          expect(run.text).toContain(role)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-CHECK-006: should refuse a role in an app nobody signs in to and answer as anyone',
    { tag: ['@spec', '@domain:cli'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Bookings and rooms in an app nobody signs in to, rooms open to anyone
      const root = await makeProject(OPEN_YAML)
      try {
        // WHEN: The assistant checks as a member
        const refused = await runCheck(root, ['--as', 'member'])

        // THEN: Refused because nobody signs in, showing how to check as anyone
        expect(refused.exitCode).toBe(1)
        expect(refused.text).toMatch(/signs? in/i)
        expect(refused.text).toContain('--as anyone')

        // WHEN: The assistant checks as anyone
        const { answer } = await checkJson(root, ['--as', 'anyone'])

        // THEN: Rooms are visible and bookings hidden
        expect(tableNamed(answer, 'Rooms')).toMatchObject({ hidden: false, read: true })
        expect(tableNamed(answer, 'Bookings')).toMatchObject({ hidden: true, read: false })

        // THEN: The running app lets a visitor read the rooms
        await startServerWithSchema(bootFrom(OPEN_YAML))
        expect((await request.get('/api/tables/rooms/records')).status()).toBe(200)
        expect((await request.get('/api/tables/bookings/records')).status()).not.toBe(200)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-CHECK-007: should fit an app of twenty kinds of thing in 4,096 bytes and say how many it left out',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app with twenty kinds of thing, each with five details only admins read
      const root = await makeProject(yardYaml())
      try {
        // WHEN: The assistant checks it as a member
        const { answer, raw } = await checkJson(root, ['--as', 'member'])

        // THEN: The whole answer fits 4,096 bytes and its first sentence 500
        expect(utf8Bytes(raw)).toBeLessThanOrEqual(ANSWER_MAX_BYTES)
        expect(utf8Bytes(answer.summary)).toBeLessThanOrEqual(SUMMARY_MAX_BYTES)

        // THEN: It keeps the true total, leaves some out, and says how many and how to ask
        expect(answer.total).toBe(20)
        expect(answer.tables.length).toBeGreaterThan(0)
        expect(answer.tables.length).toBeLessThan(20)
        const text = await runCheck(root, ['--as', 'member'])
        expect(text.exitCode).toBe(0)
        expect(utf8Bytes(text.stdout)).toBeLessThanOrEqual(ANSWER_MAX_BYTES)
        expect(text.stdout).toContain(String(20 - answer.tables.length))
        expect(text.stdout).toContain('--about')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-CHECK-008: should find the bookings when asked about jobs, the business word for them',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Bookings the business calls jobs in its glossary
      const root = await makeProject(CREW_YAML)
      try {
        // WHEN: The assistant asks whether a member can see the jobs
        const { answer } = await checkJson(root, ['--as', 'member', '--about', 'jobs'])

        // THEN: The answer is about the bookings
        expect(answer.total).toBe(1)
        expect(answer.tables.map((table) => table.name)).toEqual(['Bookings'])
        expect(tableNamed(answer, 'Bookings')).toMatchObject({
          hidden: false,
          read: true,
          create: true,
        })
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'CLI-CHECK-REGRESSION: the assistant proves who sees what, as a member, as anyone, and in an open app',
    { tag: ['@regression', '@domain:cli'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signOut }) => {
      const crew = await makeProject(CREW_YAML)
      const open = await makeProject(OPEN_YAML)
      const yard = await makeProject(yardYaml())
      try {
        await test.step('CLI-CHECK-005: an unknown role is refused with the roles', async () => {
          const run = await runCheck(crew, ['--as', 'accountant'])
          expect(run.exitCode).toBe(1)
          for (const role of ['admin', 'member', 'viewer', 'manager']) {
            expect(run.text).toContain(role)
          }
        })

        await test.step('CLI-CHECK-007: twenty kinds of thing fit 4,096 bytes', async () => {
          const { answer, raw } = await checkJson(yard, ['--as', 'member'])
          expect(utf8Bytes(raw)).toBeLessThanOrEqual(ANSWER_MAX_BYTES)
          expect(answer.total).toBe(20)
          expect(answer.tables.length).toBeLessThan(20)
        })

        await test.step('CLI-CHECK-008: jobs are the bookings', async () => {
          const { answer } = await checkJson(crew, ['--as', 'member', '--about', 'jobs'])
          expect(answer.tables.map((table) => table.name)).toEqual(['Bookings'])
        })

        await startServerWithSchema(bootFrom(CREW_YAML))

        await test.step('CLI-CHECK-004: as anyone, clients visible and invoices hidden', async () => {
          const { answer } = await checkJson(crew, ['--as', 'anyone'])
          expect(tableNamed(answer, 'Clients')).toMatchObject({ hidden: false, read: true })
          expect(tableNamed(answer, 'Invoices')).toMatchObject({ hidden: true })
          expect((await request.get('/api/tables/clients/records')).status()).toBe(200)
        })

        await test.step('CLI-CHECK-001: a member sees employees, not their salary', async () => {
          const { answer } = await checkJson(crew, ['--as', 'member', '--about', 'salaries'])
          expect(utf8Bytes(answer.summary)).toBeLessThanOrEqual(SUMMARY_MAX_BYTES)
          expect(tableNamed(answer, 'Employees').hiddenDetails).toEqual(['Salary'])
        })

        await test.step('CLI-CHECK-002: every verdict agrees with the member’s own requests', async () => {
          const { answer } = await checkJson(crew, ['--as', 'member'])
          await signOut()
          await createAuthenticatedMember({ email: 'deckhand@harbour.test' })
          for (const stored of Object.keys(CREW_TABLES) as CrewTable[]) {
            await expectAgreesWithServer(request, answer, stored)
          }
        })

        await test.step('CLI-CHECK-003: the payroll is hidden, and not found for a member', async () => {
          const { answer } = await checkJson(crew, ['--as', 'member'])
          expect(tableNamed(answer, 'Payroll runs').hidden).toBe(true)
          expect((await request.get('/api/tables/payroll_runs/records')).status()).toBe(404)
        })

        await test.step('CLI-CHECK-006: an open app is checked as anyone', async () => {
          const refused = await runCheck(open, ['--as', 'member'])
          expect(refused.exitCode).toBe(1)
          expect(refused.text).toContain('--as anyone')
          const { answer } = await checkJson(open, ['--as', 'anyone'])
          expect(tableNamed(answer, 'Rooms')).toMatchObject({ hidden: false, read: true })
          await startServerWithSchema(bootFrom(OPEN_YAML), { freshDatabase: true })
          expect((await request.get('/api/tables/rooms/records')).status()).toBe(200)
        })
      } finally {
        await Promise.all(
          [crew, open, yard].map((root) => rm(root, { recursive: true, force: true }))
        )
      }
    }
  )
})
