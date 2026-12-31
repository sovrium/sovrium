/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  findJsonRpcResponse,
  legacyInitializeRequest,
  runMcpStdioSession,
} from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for the business's own words: the root `glossary:` key
 *
 * Source: docs/user-stories/as-business-owner/ai/glossary.md (US-AI-GLOSSARY)
 * Decision: DEC-1917
 * Schema: src/domain/models/app/glossary/glossary.ts
 *
 * The searches and renames that read it are the edit operations', asserted here only where the
 * glossary changes their answer.
 *
 * Every fixture below decodes under `sovrium validate`.
 */

test.use({ serverMode: 'inprocess' })

const APP_NAME = 'atelier'

/** The studio's own words, as the owner said them over a few conversations. */
const GLOSSARY = `glossary:
  - term: Customer
    meaning: Someone who has bought from us at least once
    table: clients
    avoid: [client]
  - term: Job
    meaning: A booking of three hours or more
    table: bookings
    avoid: [gig]
  - term: Deadline
    table: invoices
    field: due_date
  - term: Head of team
    role: manager
  - term: Quiet week
    meaning: A week with fewer than five jobs, when we chase unpaid invoices
`

/** Clients, invoices with a due date, and studio bookings; a page for clients and one for bookings. */
const STUDIO_YAML = `# Atelier Lune: a two-person design studio and its recording room.
name: ${APP_NAME}
version: 1.0.0
description: Clients, invoices and studio bookings of a small design studio
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: manager
      level: 60
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
  - id: 2
    name: invoices
    label: Invoice
    labelPlural: Invoices
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text, required: true }
      - { id: 2, name: due_date, label: Due date, type: date }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
  - id: 3
    name: bookings
    label: Booking
    labelPlural: Bookings
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
pages:
  - name: clients
    path: /clients
    components:
      - type: table
        dataSource:
          table: clients
        columns:
          - { field: company, label: Client }
  - name: invoices
    path: /invoices
    components:
      - type: table
        dataSource:
          table: invoices
        columns:
          - { field: reference, label: Reference }
  - name: bookings
    path: /bookings
    components:
      - type: table
        dataSource:
          table: bookings
        columns:
          - { field: title, label: Title }
`

const STUDIO_WITH_GLOSSARY_YAML = `${STUDIO_YAML}${GLOSSARY}`

/** A recording studio's bookings, in an app nobody signs in to. */
const NO_SIGN_IN_YAML = `# The studio's bookings: nobody signs in, the owner reads them on her machine.
name: ${APP_NAME}
version: 1.0.0
description: Bookings of a recording studio
tables:
  - id: 1
    name: bookings
    label: Booking
    labelPlural: Bookings
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
`

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

interface Finding {
  readonly path: string
  readonly message: string
  readonly severity?: string
}

interface ValidateReport {
  readonly valid: boolean
  readonly findings: readonly Finding[]
}

interface OpResult {
  readonly status: string
  readonly summary: string
  readonly reason?: string
  readonly places?: ReadonlyArray<Record<string, unknown>>
}

/** A one-file project holding `yaml` as its `app.yaml`. */
async function makeProject(yaml: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-glossary-'))
  await writeFile(join(root, 'app.yaml'), yaml, 'utf-8')
  return root
}

const configOf = (root: string): string => join(root, 'app.yaml')

const readConfig = async (root: string): Promise<string> => readFile(configOf(root), 'utf-8')

const utf8Bytes = (text: string): number => Buffer.byteLength(text, 'utf-8')

/** `sovrium validate <config> --json`, read as its one report. */
async function validateProject(root: string): Promise<ValidateReport> {
  const run = await captureCliCommand('validate', [configOf(root), '--json'])
  const line = run.stdout
    .trim()
    .split('\n')
    .find((candidate) => candidate.startsWith('{'))
  expect(
    line,
    `validate printed no JSON report.\nstdout: ${run.stdout}\nstderr: ${run.stderr}`
  ).toBeDefined()
  return JSON.parse(line ?? '{}') as ValidateReport
}

/** Validate `yaml` in a throwaway project. */
async function validateYaml(yaml: string): Promise<ValidateReport> {
  const root = await makeProject(yaml)
  try {
    return await validateProject(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** The findings a report raised about the glossary, as one line each. */
const glossaryFindings = (report: ValidateReport): string =>
  report.findings
    .filter((finding) => finding.path.startsWith('glossary'))
    .map((finding) => `${finding.path}: ${finding.message}`)
    .join('\n')

/**
 * Assert `yaml` is refused for its glossary, the message naming each word in
 * `names`. A refusal for any other reason would prove nothing.
 */
async function expectGlossaryRefused(yaml: string, names: readonly string[]): Promise<void> {
  const report = await validateYaml(yaml)
  expect(report.valid, `accepted:\n${yaml.slice(yaml.indexOf('glossary:'))}`).toBe(false)
  const said = glossaryFindings(report)
  expect(said, `no glossary finding among: ${JSON.stringify(report.findings)}`).not.toBe('')
  for (const name of names) expect(said).toContain(name)
}

/** `sovrium op <name> --json '<arguments>' --project <root>`, read as its one result. */
async function runOp(root: string, name: string, args: Record<string, unknown>) {
  const run = await captureCliCommand('op', [
    name,
    '--json',
    JSON.stringify(args),
    '--project',
    root,
  ])
  let parsed: unknown
  try {
    parsed = JSON.parse(run.stdout.trim())
  } catch {
    throw new Error(
      `sovrium op ${name} did not print one JSON result.\nexit ${String(run.exitCode)}\n` +
        `stdout: ${run.stdout}\nstderr: ${run.stderr}`
    )
  }
  return { exitCode: run.exitCode, result: parsed as OpResult }
}

function callTool(id: number, name: string, args: Record<string, unknown> = {}) {
  return { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }
}

/** The text of the tool result answering `id`. */
function toolTextOf(messages: ReadonlyArray<Record<string, unknown>>, id: number): string {
  const response = findJsonRpcResponse(messages, id)
  expect(response, `no JSON-RPC response for id=${String(id)}`).toBeDefined()
  expect(response?.error, `id=${String(id)} answered a protocol error`).toBeUndefined()
  const result = response?.result as
    | { readonly isError?: boolean; readonly content?: ReadonlyArray<{ readonly text?: string }> }
    | undefined
  expect(result?.isError ?? false, result?.content?.[0]?.text).toBe(false)
  return result?.content?.[0]?.text ?? ''
}

/** The studio's glossary with one entry appended, for the refusal cases. */
const withEntry = (entry: string): string => `${STUDIO_WITH_GLOSSARY_YAML}${entry}`

test.describe('US-AI-GLOSSARY: The business glossary', () => {
  // ============================================================================
  // @spec tests — one per acceptance criterion
  // ============================================================================

  test(
    'APP-GLOSSARY-001: should accept a glossary and change nothing a member sees',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
      // GIVEN: Clients, and a glossary saying the business calls them customers and never clients
      const root = await makeProject(STUDIO_WITH_GLOSSARY_YAML)
      try {
        // WHEN: The app is checked
        const report = await validateProject(root)

        // THEN: It is valid
        expect(report.valid, JSON.stringify(report.findings)).toBe(true)

        // WHEN: It starts, and a member records a client and opens the clients page
        await startServerWithSchema(Bun.YAML.parse(await readConfig(root)) as AppEncoded)
        await createAuthenticatedMember()
        const created = await request.post('/api/tables/clients/records', {
          data: { fields: { company: 'Maison Verte' } },
        })
        expect(created.status()).toBe(201)
        await page.goto('/clients')

        // THEN: The record is there, under the heading the page declares: the
        //       word the glossary avoids is not rewritten on screen
        await expect(page.getByText('Maison Verte')).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'Client', exact: true })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'Customer' })).toHaveCount(0)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-GLOSSARY-002: should refuse a word standing for something the app does not have, naming the nearest name',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: The studio's clients, invoices with a due date, its pages and its manager role
      // POSITIVE CONTROL: the studio and its glossary are valid as they stand
      const control = await validateYaml(STUDIO_WITH_GLOSSARY_YAML)
      expect(control.valid, JSON.stringify(control.findings)).toBe(true)

      // WHEN: A word stands for a kind of thing the app does not have ("clents")
      // THEN: Refused, naming the word and the kind of thing it most likely meant
      await expectGlossaryRefused(withEntry('  - term: Key account\n    table: clents\n'), [
        'Key account',
        'clients',
      ])

      // WHEN: A word stands for a detail invoices do not have ("due_dat")
      // THEN: Refused, naming the word and the detail it most likely meant
      await expectGlossaryRefused(
        withEntry('  - term: Payment day\n    table: invoices\n    field: due_dat\n'),
        ['Payment day', 'due_date']
      )

      // WHEN: A word stands for a page the app does not have ("invoice")
      // THEN: Refused, naming the word and the page it most likely meant
      await expectGlossaryRefused(withEntry('  - term: Billing\n    page: invoice\n'), [
        'Billing',
        'invoices',
      ])

      // WHEN: A word stands for a role the app does not have ("manger")
      // THEN: Refused, naming the word and the role it most likely meant
      await expectGlossaryRefused(withEntry('  - term: Boss\n    role: manger\n'), [
        'Boss',
        'manager',
      ])
    }
  )

  test(
    "APP-GLOSSARY-003: should refuse an entry naming a detail with no kind of thing, standing for two things, repeating a word, avoiding another entry's word, or saying nothing beyond its word",
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: The studio and its valid glossary
      const control = await validateYaml(STUDIO_WITH_GLOSSARY_YAML)
      expect(control.valid, JSON.stringify(control.findings)).toBe(true)

      // WHEN: An entry names a detail with no kind of thing
      // THEN: Refused, naming the word
      await expectGlossaryRefused(withEntry('  - term: Payment day\n    field: due_date\n'), [
        'Payment day',
      ])

      // WHEN: An entry stands for two things at once
      // THEN: Refused, naming the word
      await expectGlossaryRefused(
        withEntry('  - term: Studio\n    table: bookings\n    page: bookings\n'),
        ['Studio']
      )

      // WHEN: The same word is recorded twice, in another letter case and number
      // THEN: Refused, naming the word
      await expectGlossaryRefused(withEntry('  - term: customers\n    table: clients\n'), [
        'customers',
      ])

      // WHEN: An entry avoids a word that is another entry's word ("job")
      // THEN: Refused, naming the avoided word
      await expectGlossaryRefused(
        withEntry('  - term: Session\n    table: bookings\n    avoid: [job]\n'),
        ['job']
      )

      // WHEN: An entry says nothing beyond its word
      // THEN: Refused, naming the word
      await expectGlossaryRefused(withEntry('  - term: Retainer\n'), ['Retainer'])
    }
  )

  test(
    'APP-GLOSSARY-004: should refuse a word standing for a role in an app nobody signs in to',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Bookings in an app nobody signs in to
      // WHEN: A glossary word stands for the admin role
      const report = await validateYaml(
        `${NO_SIGN_IN_YAML}glossary:\n  - term: Owner\n    role: admin\n`
      )

      // THEN: Refused, because nobody signs in to this app
      expect(report.valid).toBe(false)
      const said = glossaryFindings(report)
      expect(said).toContain('Owner')
      expect(said).toMatch(/signs? in/i)

      // AND: POSITIVE CONTROL: the same word standing for the bookings is valid
      const control = await validateYaml(
        `${NO_SIGN_IN_YAML}glossary:\n  - term: Session\n    table: bookings\n`
      )
      expect(control.valid, JSON.stringify(control.findings)).toBe(true)
    }
  )

  test(
    'APP-GLOSSARY-009: should hold a rule about the invoices and a rule about nothing in particular as valid, and refuse a rule about a kind of thing the app does not have and an entry that is both a word and a rule',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: The studio, its words, a rule about the invoices and a rule about nothing in particular
      const withRules = withEntry(
        '  - rule: We never send an invoice on a Sunday\n    table: invoices\n' +
          '  - rule: A quote is valid for thirty days\n'
      )

      // WHEN: The app is checked
      const report = await validateYaml(withRules)

      // THEN: It is valid, the rules standing beside the words
      expect(report.valid, JSON.stringify(report.findings)).toBe(true)

      // WHEN: A rule is about a kind of thing the app does not have ("invoice", singular)
      // THEN: Refused, naming the rule's target and the nearest name the app has
      await expectGlossaryRefused(
        withEntry('  - rule: We never send an invoice on a Sunday\n    table: invoice\n'),
        ['invoice', 'invoices']
      )

      // WHEN: One entry is both a word and a rule
      // THEN: Refused, naming the word
      await expectGlossaryRefused(
        withEntry('  - term: Retainer\n    rule: A retainer is billed on the first of the month\n'),
        ['Retainer']
      )
    }
  )

  test(
    "APP-GLOSSARY-005: should find the bookings by the owner's word and by a word the business avoids",
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Bookings shown on their page, and a glossary calling them jobs, never gigs
      const root = await makeProject(STUDIO_WITH_GLOSSARY_YAML)
      try {
        // WHEN: The owner asks "where are the jobs?"
        const jobs = await runOp(root, 'where_is', { query: 'jobs' })

        // THEN: The bookings and their page, said in the owner's word with its meaning
        expect(jobs.result.status).toBe('found')
        expect(jobs.result.places).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ kind: 'entity', name: 'Bookings', showMe: '/bookings' }),
          ])
        )
        expect(jobs.result.summary).toContain('Job')
        expect(jobs.result.summary).toContain('A booking of three hours or more')
        expect(utf8Bytes(jobs.result.summary)).toBeLessThanOrEqual(500)

        // WHEN: Someone asks for the gigs, a word the business does not use
        const gigs = await runOp(root, 'where_is', { query: 'gig' })

        // THEN: The same bookings, the answer giving the owner's word
        expect(gigs.result.status).toBe('found')
        expect(gigs.result.places).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ kind: 'entity', name: 'Bookings', showMe: '/bookings' }),
          ])
        )
        expect(gigs.result.summary).toContain('Job')
        expect(utf8Bytes(gigs.result.summary)).toBeLessThanOrEqual(500)

        // AND: Nothing was written
        expect(await readConfig(root)).toBe(STUDIO_WITH_GLOSSARY_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-GLOSSARY-006: should answer a word standing for a role with the role, and one standing for nothing with its meaning',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: A glossary word for the manager role, and one standing for nothing in particular
      const root = await makeProject(STUDIO_WITH_GLOSSARY_YAML)
      try {
        // WHEN: The owner asks where the head of team is
        const role = await runOp(root, 'where_is', { query: 'head of team' })

        // THEN: Found, no place to open, the answer naming the role
        expect(role.result.status).toBe('found')
        expect(role.result.places).toEqual([])
        expect(role.result.summary).toMatch(/manager/i)
        expect(utf8Bytes(role.result.summary)).toBeLessThanOrEqual(500)

        // WHEN: The owner asks about a quiet week
        const meaning = await runOp(root, 'where_is', { query: 'quiet week' })

        // THEN: Found, no place to open, the answer giving its meaning
        expect(meaning.result.status).toBe('found')
        expect(meaning.result.places).toEqual([])
        expect(meaning.result.summary).toContain('fewer than five jobs')

        // AND: Nothing was written
        expect(await readConfig(root)).toBe(STUDIO_WITH_GLOSSARY_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-GLOSSARY-007: should rename the bookings when the owner renames the jobs, keeping the glossary entry',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Bookings, and a glossary calling them jobs
      const root = await makeProject(STUDIO_WITH_GLOSSARY_YAML)
      try {
        // WHEN: The owner says "call the jobs missions"
        const run = await runOp(root, 'rename_label', { from: 'jobs', to: 'Missions' })

        // THEN: Done, and the app finds the bookings as missions
        expect(run.result.status).toBe('done')
        const found = await runOp(root, 'where_is', { query: 'missions' })
        expect(found.result.places).toEqual(
          expect.arrayContaining([expect.objectContaining({ kind: 'entity', name: 'Missions' })])
        )

        // AND: The stored name, which the data is kept under, is unchanged
        const written = await readConfig(root)
        expect(written).toContain('    name: bookings\n')

        // AND: The glossary entry is as the owner left it
        const glossary = (Bun.YAML.parse(written) as { glossary: ReadonlyArray<unknown> }).glossary
        expect(glossary).toContainEqual({
          term: 'Job',
          meaning: 'A booking of three hours or more',
          table: 'bookings',
          avoid: ['gig'],
        })

        // AND: The app is still valid
        const report = await validateProject(root)
        expect(report.valid, JSON.stringify(report.findings)).toBe(true)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-GLOSSARY-008: should serve the glossary alone to an assistant reading the configuration over MCP',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: The studio with its glossary
      const root = await makeProject(STUDIO_WITH_GLOSSARY_YAML)
      try {
        // WHEN: An assistant reads the configuration at the glossary
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            callTool(2, `${APP_NAME}_config_read`, { path: 'glossary' }),
          ],
        })
        const text = toolTextOf(session.messages, 2)

        // THEN: Every entry is there
        for (const term of ['Customer', 'Job', 'Deadline', 'Head of team', 'Quiet week']) {
          expect(text).toContain(term)
        }
        expect(text).toContain('A booking of three hours or more')

        // AND: Nothing of the rest of the app is
        expect(text).not.toContain('emailAndPassword')
        expect(text).not.toContain('labelPlural')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) The file's ONE regression: each @spec is a step.
  // ============================================================================

  test(
    'APP-GLOSSARY-REGRESSION: the business glossary is read by assistants and never seen in the app',
    { tag: ['@regression', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
      const root = await makeProject(STUDIO_WITH_GLOSSARY_YAML)
      try {
        await test.step('APP-GLOSSARY-001: a glossary changes nothing a member sees', async () => {
          const report = await validateProject(root)
          expect(report.valid, JSON.stringify(report.findings)).toBe(true)
          await startServerWithSchema(Bun.YAML.parse(await readConfig(root)) as AppEncoded)
          await createAuthenticatedMember()
          const created = await request.post('/api/tables/clients/records', {
            data: { fields: { company: 'Maison Verte' } },
          })
          expect(created.status()).toBe(201)
          await page.goto('/clients')
          await expect(page.getByText('Maison Verte')).toBeVisible()
          await expect(
            page.getByRole('columnheader', { name: 'Client', exact: true })
          ).toBeVisible()
          await expect(page.getByRole('columnheader', { name: 'Customer' })).toHaveCount(0)
        })

        await test.step('APP-GLOSSARY-008: the glossary alone over MCP', async () => {
          const session = await runMcpStdioSession({
            args: ['--project', root],
            send: [
              legacyInitializeRequest(1),
              callTool(2, `${APP_NAME}_config_read`, { path: 'glossary' }),
            ],
          })
          const text = toolTextOf(session.messages, 2)
          for (const term of ['Customer', 'Job', 'Deadline', 'Head of team', 'Quiet week']) {
            expect(text).toContain(term)
          }
          expect(text).not.toContain('emailAndPassword')
        })

        await test.step('APP-GLOSSARY-002: a word for something the app lacks is refused, naming the nearest name', async () => {
          await expectGlossaryRefused(withEntry('  - term: Key account\n    table: clents\n'), [
            'Key account',
            'clients',
          ])
          await expectGlossaryRefused(
            withEntry('  - term: Payment day\n    table: invoices\n    field: due_dat\n'),
            ['Payment day', 'due_date']
          )
          await expectGlossaryRefused(withEntry('  - term: Billing\n    page: invoice\n'), [
            'Billing',
            'invoices',
          ])
          await expectGlossaryRefused(withEntry('  - term: Boss\n    role: manger\n'), [
            'Boss',
            'manager',
          ])
        })

        await test.step('APP-GLOSSARY-003: a malformed, repeated, conflicting or empty entry is refused', async () => {
          await expectGlossaryRefused(withEntry('  - term: Payment day\n    field: due_date\n'), [
            'Payment day',
          ])
          await expectGlossaryRefused(
            withEntry('  - term: Studio\n    table: bookings\n    page: bookings\n'),
            ['Studio']
          )
          await expectGlossaryRefused(withEntry('  - term: customers\n    table: clients\n'), [
            'customers',
          ])
          await expectGlossaryRefused(
            withEntry('  - term: Session\n    table: bookings\n    avoid: [job]\n'),
            ['job']
          )
          await expectGlossaryRefused(withEntry('  - term: Retainer\n'), ['Retainer'])
        })

        await test.step('APP-GLOSSARY-004: a role in an app nobody signs in to is refused', async () => {
          const report = await validateYaml(
            `${NO_SIGN_IN_YAML}glossary:\n  - term: Owner\n    role: admin\n`
          )
          expect(report.valid).toBe(false)
          const said = glossaryFindings(report)
          expect(said).toContain('Owner')
          expect(said).toMatch(/signs? in/i)
          const control = await validateYaml(
            `${NO_SIGN_IN_YAML}glossary:\n  - term: Session\n    table: bookings\n`
          )
          expect(control.valid, JSON.stringify(control.findings)).toBe(true)
        })

        await test.step('APP-GLOSSARY-009: rules beside the words are valid; a rule about nothing the app has, or a word and a rule in one entry, are refused', async () => {
          const report = await validateYaml(
            withEntry(
              '  - rule: We never send an invoice on a Sunday\n    table: invoices\n' +
                '  - rule: A quote is valid for thirty days\n'
            )
          )
          expect(report.valid, JSON.stringify(report.findings)).toBe(true)
          await expectGlossaryRefused(
            withEntry('  - rule: We never send an invoice on a Sunday\n    table: invoice\n'),
            ['invoice', 'invoices']
          )
          await expectGlossaryRefused(
            withEntry(
              '  - term: Retainer\n    rule: A retainer is billed on the first of the month\n'
            ),
            ['Retainer']
          )
        })

        await test.step("APP-GLOSSARY-005: the bookings are found by the owner's word and an avoided word", async () => {
          const jobs = await runOp(root, 'where_is', { query: 'jobs' })
          expect(jobs.result.status).toBe('found')
          expect(jobs.result.places).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ kind: 'entity', name: 'Bookings', showMe: '/bookings' }),
            ])
          )
          expect(jobs.result.summary).toContain('A booking of three hours or more')
          expect(utf8Bytes(jobs.result.summary)).toBeLessThanOrEqual(500)
          const gigs = await runOp(root, 'where_is', { query: 'gig' })
          expect(gigs.result.status).toBe('found')
          expect(gigs.result.summary).toContain('Job')
          expect(await readConfig(root)).toBe(STUDIO_WITH_GLOSSARY_YAML)
        })

        await test.step('APP-GLOSSARY-006: a role word answers the role, a word for nothing its meaning', async () => {
          const role = await runOp(root, 'where_is', { query: 'head of team' })
          expect(role.result.status).toBe('found')
          expect(role.result.places).toEqual([])
          expect(role.result.summary).toMatch(/manager/i)
          const meaning = await runOp(root, 'where_is', { query: 'quiet week' })
          expect(meaning.result.status).toBe('found')
          expect(meaning.result.places).toEqual([])
          expect(meaning.result.summary).toContain('fewer than five jobs')
        })

        await test.step('APP-GLOSSARY-007: renaming the jobs renames the bookings, keeping the entry', async () => {
          const renamed = await makeProject(STUDIO_WITH_GLOSSARY_YAML)
          try {
            const run = await runOp(renamed, 'rename_label', { from: 'jobs', to: 'Missions' })
            expect(run.result.status).toBe('done')
            const found = await runOp(renamed, 'where_is', { query: 'missions' })
            expect(found.result.places).toEqual(
              expect.arrayContaining([
                expect.objectContaining({ kind: 'entity', name: 'Missions' }),
              ])
            )
            const written = await readConfig(renamed)
            expect(written).toContain('    name: bookings\n')
            const glossary = (Bun.YAML.parse(written) as { glossary: ReadonlyArray<unknown> })
              .glossary
            expect(glossary).toContainEqual({
              term: 'Job',
              meaning: 'A booking of three hours or more',
              table: 'bookings',
              avoid: ['gig'],
            })
            const report = await validateProject(renamed)
            expect(report.valid, JSON.stringify(report.findings)).toBe(true)
          } finally {
            await rm(renamed, { recursive: true, force: true })
          }
        })
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )
})
