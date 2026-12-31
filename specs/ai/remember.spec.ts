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
import {
  captureCliCommand,
  legacyInitializeRequest,
  runMcpStdioSession,
} from '@/specs/fixtures/cli'
import { readAppText } from '@/specs/helpers/app-layout'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for `remember`: the app keeps each word and rule the owner states
 *
 * Source: docs/user-stories/as-business-owner/ai/remember.md (US-AI-REMEMBER)
 * The other operations: specs/ai/edit-operations.spec.ts (US-AI-EDIT-OPERATIONS)
 * The glossary it writes: specs/ai/glossary.spec.ts (US-AI-GLOSSARY)
 *
 * Each call is made once, through `sovrium op remember --json` or the one app's
 * stdio MCP, exactly as the weakest supported model would make it. The base
 * fixture is the one `edit-operations.spec.ts` decodes with `sovrium validate`.
 */

test.use({ serverMode: 'inprocess' })

const APP_NAME = 'atelier'

/** Clients and invoices of a two-person design studio, with no glossary yet. */
const BASE_YAML = `# Atelier Lune: the clients and invoices of a two-person design studio.
name: ${APP_NAME}
version: 1.0.0
description: Clients and invoices of a small design studio
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
      - { id: 2, name: email, label: Email, type: email }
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
      - { id: 2, name: amount, label: Amount, type: currency, currency: EUR }
      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
pages:
  - name: invoices
    path: /invoices
    components:
      - type: table
        dataSource:
          table: invoices
        columns:
          - { field: reference, label: Reference }
          - { field: amount, label: Amount }
`

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/** A one-file project holding `yaml` as its `app.yaml`. */
async function makeProject(yaml: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-remember-'))
  await writeFile(join(root, 'app.yaml'), yaml, 'utf-8')
  return root
}

const configOf = (root: string): string => join(root, 'app.yaml')

/** The whole app as written: the root file, and what it keeps in files of their own. */
const readConfig = async (root: string): Promise<string> => readAppText(root)

const utf8Bytes = (text: string): number => Buffer.byteLength(text, 'utf-8')

/** The configuration the operation left on disk. */
const appOf = async (root: string): Promise<AppEncoded> =>
  Bun.YAML.parse(await readConfig(root)) as AppEncoded

interface OpResult {
  readonly status: string
  readonly summary: string
  readonly reason?: string
  readonly places?: ReadonlyArray<Record<string, unknown>>
}

/** `sovrium op <name> --json '<arguments>' --project <root>`, read as its one result. */
async function runOp(
  root: string,
  name: string,
  args: Record<string, unknown>
): Promise<{ readonly exitCode: number | null; readonly result: OpResult }> {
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
  expect(typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)).toBe(true)
  return { exitCode: run.exitCode, result: parsed as OpResult }
}

// ---------------------------------------------------------------------------

test.describe('US-AI-REMEMBER: the app keeps each word and rule the owner states', () => {
  test(
    'CLI-OP-108: should remember that the business calls its clients customers, and find them by that word',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Atelier Lune's clients and invoices, with no glossary yet
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: the owner says "we call them customers, never clients: someone who has bought from us"
        const run = await runOp(root, 'remember', {
          term: 'Customer',
          meaning: 'Someone who has bought from us at least once',
          for: 'Clients',
          avoid: ['client'],
        })

        // THEN: it is done, said in the owner's words, within 500 bytes
        expect(run.result.status).toBe('done')
        expect(run.result.summary).toMatch(/^Remembered/)
        expect(run.result.summary).toContain('Customer')
        expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
        // AND: the glossary holds the word, standing for the clients by their stored name
        const app = await appOf(root)
        expect(app.glossary).toEqual([
          {
            term: 'Customer',
            meaning: 'Someone who has bought from us at least once',
            table: 'clients',
            avoid: ['client'],
          },
        ])
        // AND: the app is still valid, and the customers are found by the owner's word
        const validated = await captureCliCommand('validate', [configOf(root)])
        expect(validated.exitCode, validated.stderr).toBe(0)
        const found = await runOp(root, 'where_is', { query: 'customers' })
        expect(JSON.stringify(found.result.places)).toContain('Clients')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-109: should replace a word said again, forget it on request, and refuse to forget a word it does not hold',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the studio has taught the app that its clients are customers
      const root = await makeProject(BASE_YAML)
      try {
        const first = await runOp(root, 'remember', {
          term: 'Customer',
          meaning: 'Someone who has bought from us at least once',
          for: 'Clients',
        })
        expect(first.result.status).toBe('done')

        // WHEN: the owner gives the word a sharper meaning
        const again = await runOp(root, 'remember', {
          term: 'customer',
          meaning: 'Someone who has paid at least one invoice',
          for: 'Clients',
        })

        // THEN: the one entry now carries the new meaning
        expect(again.result.status).toBe('done')
        const replaced = (await appOf(root)).glossary ?? []
        expect(replaced).toHaveLength(1)
        expect(replaced[0]).toMatchObject({
          meaning: 'Someone who has paid at least one invoice',
        })

        // WHEN: the owner asks to forget a word the app never learnt
        const before = await readConfig(root)
        const unknown = await runOp(root, 'remember', { term: 'Supplier', forget: true })

        // THEN: refused as not found, offering the word it holds, and nothing is written
        expect(unknown.result.status).toBe('refused')
        expect(unknown.result.reason).toBe('not-found')
        expect(unknown.result.summary).toContain('Customer')
        expect(await readConfig(root)).toBe(before)

        // WHEN: the owner asks to forget the customers
        const forgotten = await runOp(root, 'remember', { term: 'Customer', forget: true })

        // THEN: the word is gone, and the clients themselves are untouched
        expect(forgotten.result.status).toBe('done')
        const after = await appOf(root)
        expect(after.glossary ?? []).toHaveLength(0)
        expect(after.tables?.map((table) => table.name)).toEqual(['clients', 'invoices'])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-110: should remember a rule about the invoices once, in the glossary, never in the decisions register',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Atelier Lune's clients and invoices
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: the owner says "we never send an invoice on a Sunday"
        const rule = {
          rule: 'We never send an invoice on a Sunday',
          for: 'Invoices',
        }
        const run = await runOp(root, 'remember', rule)

        // THEN: it is done, and the glossary holds the rule about the invoices
        expect(run.result.status).toBe('done')
        expect(run.result.summary).toMatch(/^Remembered/)
        const app = await appOf(root)
        expect(app.glossary).toEqual([
          { rule: 'We never send an invoice on a Sunday', table: 'invoices' },
        ])
        // AND: no decision record is invented for it
        expect((app as Record<string, unknown>).decisions).toBeUndefined()
        // AND: the app is still valid
        const validated = await captureCliCommand('validate', [configOf(root)])
        expect(validated.exitCode, validated.stderr).toBe(0)

        // WHEN: the owner says the same rule again
        const written = await readConfig(root)
        const again = await runOp(root, 'remember', rule)

        // THEN: done with nothing changed, the file keeping its bytes
        expect(again.result.status).toBe('done')
        expect(await readConfig(root)).toBe(written)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-111: should refuse a call that holds both a word and a rule, or neither, saying it takes exactly one',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Atelier Lune's clients and invoices
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: a small model sends a word and a rule in one call, then a call with neither
        const both = await runOp(root, 'remember', {
          term: 'Quote',
          rule: 'A quote is valid for thirty days',
        })
        const neither = await runOp(root, 'remember', { meaning: 'Valid for thirty days' })

        // THEN: each is refused, the summary saying one word or one rule per call
        for (const run of [both, neither]) {
          expect(run.result.status).toBe('refused')
          expect(run.result.summary).toMatch(/term/i)
          expect(run.result.summary).toMatch(/rule/i)
        }
        // AND: nothing is written
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-OP-112: should remember a word said to an AI tool connected through the one app's stdio MCP",
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Atelier Lune's clients and invoices, and an AI tool connected to this one app
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: the owner tells the AI tool "a job, for us, is an invoice over 1,000 euros"
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            {
              jsonrpc: '2.0',
              id: 3,
              method: 'tools/call',
              params: {
                name: `${APP_NAME}_remember`,
                arguments: {
                  term: 'Job',
                  meaning: 'An invoice over 1,000 euros',
                  for: 'Invoices',
                },
              },
            },
          ],
        })

        // THEN: the tool answers done
        const response = session.messages.find((message) => message.id === 3) as
          | { readonly result?: { readonly content?: ReadonlyArray<{ readonly text?: string }> } }
          | undefined
        const text = response?.result?.content?.[0]?.text
        expect(text, JSON.stringify(response)).toBeDefined()
        expect((JSON.parse(text as string) as OpResult).status).toBe('done')
        // AND: the glossary holds the word, as the terminal would have written it
        expect((await appOf(root)).glossary).toEqual([
          { term: 'Job', meaning: 'An invoice over 1,000 euros', table: 'invoices' },
        ])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE test replaying each @spec as a step on one project, words then rules.
  // ============================================================================

  test(
    'CLI-OP-REMEMBER-REGRESSION: the owner teaches the app a word and a rule, through the terminal and an AI tool',
    { tag: ['@regression', '@domain:ai'] },
    async () => {
      const root = await makeProject(BASE_YAML)
      try {
        await test.step('CLI-OP-111: refuse a word and a rule together, or neither', async () => {
          const both = await runOp(root, 'remember', {
            term: 'Quote',
            rule: 'A quote is valid for thirty days',
          })
          const neither = await runOp(root, 'remember', { meaning: 'Valid for thirty days' })
          for (const run of [both, neither]) {
            expect(run.result.status).toBe('refused')
            expect(run.result.summary).toMatch(/term/i)
            expect(run.result.summary).toMatch(/rule/i)
          }
          expect(await readConfig(root)).toBe(BASE_YAML)
        })

        await test.step('CLI-OP-108: remember customers and find them by that word', async () => {
          const run = await runOp(root, 'remember', {
            term: 'Customer',
            meaning: 'Someone who has bought from us at least once',
            for: 'Clients',
            avoid: ['client'],
          })
          expect(run.result.status).toBe('done')
          expect(run.result.summary).toMatch(/^Remembered/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect((await appOf(root)).glossary).toEqual([
            {
              term: 'Customer',
              meaning: 'Someone who has bought from us at least once',
              table: 'clients',
              avoid: ['client'],
            },
          ])
          const found = await runOp(root, 'where_is', { query: 'customers' })
          expect(JSON.stringify(found.result.places)).toContain('Clients')
        })

        await test.step('CLI-OP-109: replace a word, refuse an unknown one, forget it', async () => {
          const again = await runOp(root, 'remember', {
            term: 'customer',
            meaning: 'Someone who has paid at least one invoice',
            for: 'Clients',
          })
          expect(again.result.status).toBe('done')
          const replaced = (await appOf(root)).glossary ?? []
          expect(replaced).toHaveLength(1)
          expect(replaced[0]).toMatchObject({
            meaning: 'Someone who has paid at least one invoice',
          })

          const before = await readConfig(root)
          const unknown = await runOp(root, 'remember', { term: 'Supplier', forget: true })
          expect(unknown.result.status).toBe('refused')
          expect(unknown.result.reason).toBe('not-found')
          expect(await readConfig(root)).toBe(before)

          const forgotten = await runOp(root, 'remember', { term: 'Customer', forget: true })
          expect(forgotten.result.status).toBe('done')
          const after = await appOf(root)
          expect(after.glossary ?? []).toHaveLength(0)
          expect(after.tables?.map((table) => table.name)).toEqual(['clients', 'invoices'])
        })

        await test.step('CLI-OP-110: remember a rule once, never as a decision', async () => {
          const rule = { rule: 'We never send an invoice on a Sunday', for: 'Invoices' }
          const run = await runOp(root, 'remember', rule)
          expect(run.result.status).toBe('done')
          const app = await appOf(root)
          expect(app.glossary).toEqual([
            { rule: 'We never send an invoice on a Sunday', table: 'invoices' },
          ])
          expect((app as Record<string, unknown>).decisions).toBeUndefined()
          const validated = await captureCliCommand('validate', [configOf(root)])
          expect(validated.exitCode, validated.stderr).toBe(0)
          const written = await readConfig(root)
          expect((await runOp(root, 'remember', rule)).result.status).toBe('done')
          expect(await readConfig(root)).toBe(written)
        })

        await test.step('CLI-OP-112: remember a word said through the stdio MCP', async () => {
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              {
                jsonrpc: '2.0',
                id: 3,
                method: 'tools/call',
                params: {
                  name: `${APP_NAME}_remember`,
                  arguments: {
                    term: 'Job',
                    meaning: 'An invoice over 1,000 euros',
                    for: 'Invoices',
                  },
                },
              },
            ],
          })
          const response = session.messages.find((message) => message.id === 3) as
            | { readonly result?: { readonly content?: ReadonlyArray<{ readonly text?: string }> } }
            | undefined
          const text = response?.result?.content?.[0]?.text
          expect(text, JSON.stringify(response)).toBeDefined()
          expect((JSON.parse(text as string) as OpResult).status).toBe('done')
          expect((await appOf(root)).glossary).toEqual([
            { rule: 'We never send an invoice on a Sunday', table: 'invoices' },
            { term: 'Job', meaning: 'An invoice over 1,000 euros', table: 'invoices' },
          ])
        })
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )
})
