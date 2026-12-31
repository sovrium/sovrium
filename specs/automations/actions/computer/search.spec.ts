/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { symlink, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures'
import { parsedStepOutput } from '@/specs/fixtures/automations'
import {
  atelierNordDesk,
  byHand,
  makePersonFolder,
  removePersonFolders,
  runByHand,
  serverFolderEnv,
  stepError,
  type PersonFolder,
} from './computer-folders'
import { refusedAtelierNordApp, validateApp, type AutomationConfig } from './computer-runs'
import type { ServerFixtures } from '@/specs/fixtures/types'

/**
 * E2E Tests for computer/search
 *
 * User Story: US-AUTOMATIONS-ACTIONS-COMPUTER-SEARCH
 * Source: docs/user-stories/as-developer/automations/actions/computer/search.md;
 *         src/domain/models/app/automations/actions/computer/search.ts;
 *         ADR-115 D3 (the engine's own walk, never the system index), D5 (limits), D6 (no templated root)
 *
 * The engine searches itself, so every criterion runs on a server the operator opened to the
 * family (`SOVRIUM_COMPUTER_ACCESS=on`, the folder bound with `SOVRIUM_COMPUTER_FOLDER_<NAME>`):
 * the walk is the same one the desktop app runs. The folders are real temporary directories;
 * nothing about the walk is faked. The engine's bounds (window, depth, entries, time) are engine
 * values that may be retuned, so no criterion pins one: each asserts what the output must say
 * about it.
 *
 * Whole file on spawn: the folder bindings are read from the engine's
 * environment at boot.
 */

test.afterEach(removePersonFolders)

/** One automation, started by hand, that searches the Bank folder with `props`. */
const searching = (name: string, props: Record<string, unknown>): AutomationConfig =>
  byHand(name, [{ name: 'findStatement', type: 'computer', operator: 'search', props }])

/** Start Atelier Nord's app on a server under `env`, and sign its admin in. */
const bootDesk = async (
  {
    startServerWithSchema,
    createAuthenticatedAdmin,
  }: Pick<ServerFixtures, 'startServerWithSchema' | 'createAuthenticatedAdmin'>,
  automations: readonly AutomationConfig[],
  env: Readonly<Record<string, string>>
): Promise<void> => {
  await startServerWithSchema(atelierNordDesk(automations), { mode: 'spawn', env })
  await createAuthenticatedAdmin()
}

/** What a search step answered. */
interface SearchOutput {
  readonly results: readonly {
    readonly path: string
    readonly name: string
    readonly size: number
    readonly modifiedAt: string
  }[]
  readonly total: number
  readonly more: boolean
  readonly stoppedEarly: boolean
  readonly stoppedBy?: string
}

const searchOutput = (run: {
  readonly step: (name: string) => { readonly output?: unknown }
}): SearchOutput => parsedStepOutput(run.step('findStatement').output) as SearchOutput

/** Set when the file at `relative` was last changed, so "newest first" can be told apart. */
const changedOn = async (folder: PersonFolder, relative: string, day: string): Promise<void> => {
  const when = new Date(`${day}T09:00:00Z`)
  await utimes(join(folder.path, relative), when, when)
}

/** A bank statement as the bank's site exports it. */
const statement = (month: string): string =>
  `date,label,amount\n${month}-30,Closing balance,4210.55\n`

test.describe('US-AUTOMATIONS-ACTIONS-COMPUTER-SEARCH: Find files by name in a granted folder', () => {
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-SEARCH-001: should return the files of the folder and its subfolders whose name holds every word of the query, ignoring case and accents, newest first',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the Bank folder holds two November statements (one filed in 2025's subfolder), October's, a note, and the lock file an office suite leaves beside an open document
      const bank = await makePersonFolder('bank', {
        'Relevé Novembre 2026.pdf': statement('2026-11'),
        'archive/2025/RELEVE-novembre-2025.csv': statement('2025-11'),
        'Relevé Octobre 2026.pdf': statement('2026-10'),
        'novembre-notes.txt': 'Ask the accountant about the URSSAF line.\n',
        '.~lock.Relevé Novembre 2026.pdf#': 'camille,MacBook,2026-12-01\n',
      })
      await changedOn(bank, 'archive/2025/RELEVE-novembre-2025.csv', '2025-12-02')
      await changedOn(bank, 'Relevé Novembre 2026.pdf', '2026-12-01')
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [searching('find-statement', { folder: 'bank', query: '{{trigger.data.words}}' })],
        serverFolderEnv({ bank })
      )

      // WHEN: the run looks for "releve novembre", written without accents and in lower case
      const run = await runByHand(request, 'find-statement', { words: 'releve novembre' })

      // THEN: both November statements are found, the newest first, the subfolder's by its path in the folder
      expect(run.status, run.error).toBe('completed')
      const output = searchOutput(run)
      expect(output.results.map((result) => result.path)).toEqual([
        'Relevé Novembre 2026.pdf',
        'archive/2025/RELEVE-novembre-2025.csv',
      ])
      expect(output.results.map((result) => result.name)).toEqual([
        'Relevé Novembre 2026.pdf',
        'RELEVE-novembre-2025.csv',
      ])

      // AND: each result says how large it is and when it changed
      expect(output.results[0]?.size).toBe(Buffer.byteLength(statement('2026-11')))
      expect(Date.parse(String(output.results[0]?.modifiedAt))).toBe(
        Date.parse('2026-12-01T09:00:00Z')
      )

      // AND: the answer is whole: October and the note miss a word, the hidden lock file is skipped
      expect(output.total).toBe(2)
      expect(output.more).toBe(false)
      expect(output.stoppedEarly).toBe(false)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-SEARCH-002: should keep only the files with the extensions fileTypes names',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: November's statement exists as a PDF, a CSV and a spreadsheet the owner annotated
      const bank = await makePersonFolder('bank', {
        'statement-2026-11.PDF': statement('2026-11'),
        'statement-2026-11.csv': statement('2026-11'),
        'statement-2026-11-annotated.xlsx': 'PK\u0003\u0004 annotated workbook',
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          searching('find-statement', {
            folder: 'bank',
            query: 'statement 2026-11',
            fileTypes: ['pdf', 'csv'],
          }),
        ],
        serverFolderEnv({ bank })
      )

      // WHEN: the run looks for November's statement as a PDF or a CSV
      const run = await runByHand(request, 'find-statement')

      // THEN: the PDF (its extension in capitals) and the CSV are found, and the spreadsheet is left out
      expect(run.status, run.error).toBe('completed')
      const output = searchOutput(run)
      expect(output.results.map((result) => result.name).toSorted()).toEqual([
        'statement-2026-11.PDF',
        'statement-2026-11.csv',
      ])
      expect(output.total).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-SEARCH-003: should return the first window of a longer answer, the true total of the matches it walked and more: true',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the Scans folder holds 120 scanned receipts of December, one a day apart in time, beside two invoices
      const receipts = Object.fromEntries(
        Array.from({ length: 120 }, (_, n) => [
          `receipt-december-${String(n + 1).padStart(3, '0')}.jpg`,
          `scan ${String(n + 1)}`,
        ])
      )
      const scans = await makePersonFolder('scans', {
        ...receipts,
        'invoice-F-2026-1042.pdf': '%PDF-1.7\n%%EOF\n',
        'invoice-F-2026-1043.pdf': '%PDF-1.7\n%%EOF\n',
      })
      for (let n = 1; n <= 120; n += 1) {
        const when = new Date(Date.UTC(2026, 0, 1) + n * 86_400_000)
        await utimes(
          join(scans.path, `receipt-december-${String(n).padStart(3, '0')}.jpg`),
          when,
          when
        )
      }
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('find-receipts', [
            {
              name: 'findStatement',
              type: 'computer',
              operator: 'search',
              props: { folder: 'scans', query: 'receipt december' },
            },
          ]),
        ],
        serverFolderEnv({ scans })
      )

      // WHEN: the run looks for December's receipts
      const run = await runByHand(request, 'find-receipts')

      // THEN: it gives a first window, smaller than the answer, of the newest receipts
      expect(run.status, run.error).toBe('completed')
      const output = searchOutput(run)
      expect(output.results.length).toBeGreaterThan(0)
      expect(output.results.length).toBeLessThan(120)
      expect(output.results[0]?.name).toBe('receipt-december-120.jpg')
      expect(output.results.every((result) => result.name.startsWith('receipt-december-'))).toBe(
        true
      )

      // AND: the true total of the matches and more: true, the walk itself having finished
      expect(output.total).toBe(120)
      expect(output.more).toBe(true)
      expect(output.stoppedEarly).toBe(false)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-SEARCH-004: should not follow a symbolic link to a folder outside the granted one, and return nothing beyond it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the Bank folder holds a statement, a link to the owner's private papers and a link to a private file
      const privatePapers = await makePersonFolder('private', {
        'statement-payroll-2026-11.pdf': 'salary statement, Camille Martin, 3 950 EUR net\n',
      })
      const bank = await makePersonFolder('bank', {
        'statement-2026-11.pdf': statement('2026-11'),
      })
      await symlink(privatePapers.path, join(bank.path, 'shared'))
      await symlink(
        join(privatePapers.path, 'statement-payroll-2026-11.pdf'),
        join(bank.path, 'statement-payroll-link.pdf')
      )
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [searching('find-statement', { folder: 'bank', query: 'statement' })],
        serverFolderEnv({ bank })
      )

      // WHEN: the run looks for every statement
      const run = await runByHand(request, 'find-statement')

      // THEN: the statement inside the folder is found (the search works)
      expect(run.status, run.error).toBe('completed')
      const output = searchOutput(run)
      const paths = output.results.map((result) => result.path)
      expect(paths).toContain('statement-2026-11.pdf')

      // AND: nothing behind either link is returned, under any name
      expect(paths.some((path) => path.startsWith('shared'))).toBe(false)
      expect(paths.some((path) => path.includes('payroll'))).toBe(false)
      expect(JSON.stringify(output)).not.toContain(privatePapers.realPath)
      expect(output.total).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-SEARCH-005: should stop a walk that reaches the engine limit, return what it found and say it stopped early',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the Archive folder holds a contract at its top, and another buried 80 subfolders down, deeper than any walk goes
      const buried = Array.from({ length: 80 }, (_, n) => `y${String(n)}`).join('/')
      const archive = await makePersonFolder('archive', {
        'contract-lefevre-2024.pdf': '%PDF-1.7\ncontract 2024\n%%EOF\n',
        [`${buried}/contract-lefevre-2019.pdf`]: '%PDF-1.7\ncontract 2019\n%%EOF\n',
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('find-contract', [
            {
              name: 'findStatement',
              type: 'computer',
              operator: 'search',
              props: { folder: 'archive', query: 'contract lefevre' },
            },
          ]),
        ],
        serverFolderEnv({ archive })
      )

      // WHEN: the run looks for the Lefèvre contracts
      const run = await runByHand(request, 'find-contract')

      // THEN: the step succeeds with what the walk found before its limit
      expect(run.status, run.error).toBe('completed')
      const output = searchOutput(run)
      expect(output.results.map((result) => result.name)).toEqual(['contract-lefevre-2024.pdf'])

      // AND: it says it stopped early, and that its depth stopped it
      expect(output.stoppedEarly).toBe(true)
      expect(output.stoppedBy).toBe('depth')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-SEARCH-006: should return an empty list for a query with no match, and the step succeeds',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the Bank folder holds November's statement only
      const bank = await makePersonFolder('bank', {
        'statement-2026-11.pdf': statement('2026-11'),
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [searching('find-statement', { folder: 'bank', query: '{{trigger.data.words}}' })],
        serverFolderEnv({ bank })
      )

      // WHEN: the run looks for November's statement, then for a December one not yet downloaded
      const found = await runByHand(request, 'find-statement', { words: 'statement 2026-11' })
      const missing = await runByHand(request, 'find-statement', { words: 'statement 2026-12' })

      // THEN: the first finds it (the search works), and the second answers an empty list and succeeds
      expect(found.status, found.error).toBe('completed')
      expect(searchOutput(found).total).toBe(1)
      expect(missing.status, missing.error).toBe('completed')
      expect(searchOutput(missing)).toEqual(
        expect.objectContaining({ results: [], total: 0, more: false })
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-SEARCH-007: should refuse a template in folder and accept one in query in an automation a public webhook starts',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an automation a public webhook starts, searching with run data once in the folder, once in the query
      const inFolder = refusedAtelierNordApp('find-for-caller', [
        {
          name: 'findStatement',
          type: 'computer',
          operator: 'search',
          props: { folder: '{{trigger.data.folder}}', query: 'statement' },
        },
      ])
      const inQuery = refusedAtelierNordApp('find-for-caller', [
        {
          name: 'findStatement',
          type: 'computer',
          operator: 'search',
          props: { folder: 'bank', query: 'statement {{trigger.data.month}}' },
        },
      ])

      // WHEN: each config is validated
      const [refused, accepted] = await Promise.all([validateApp(inFolder), validateApp(inQuery)])

      // THEN: the templated query is accepted: it chooses which names match, never where the search looks
      expect(accepted.exitCode, accepted.text).toBe(0)

      // AND: the templated folder is refused, saying where in the config and the folder-name rule
      expect(refused.exitCode).not.toBe(0)
      expect(refused.text).toContain('folder')
      expect(refused.text).toContain('never a path')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-SEARCH-008: should fail folder_not_bound for an unbound folder, and computer_unavailable with the family off',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the app searches Bank, which is bound, and Accountant, which nobody bound
      const bank = await makePersonFolder('bank', {
        'statement-2026-11.pdf': statement('2026-11'),
      })
      const automations = [
        searching('find-statement', { folder: 'bank', query: 'statement' }),
        byHand('find-for-accountant', [
          {
            name: 'findStatement',
            type: 'computer',
            operator: 'search',
            props: { folder: 'accountant', query: 'statement' },
          },
        ]),
      ]
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        automations,
        serverFolderEnv({ bank })
      )

      // WHEN: both searches run
      const bound = await runByHand(request, 'find-statement')
      const unbound = await runByHand(request, 'find-for-accountant')

      // THEN: the bound folder is searched, and the unbound one fails folder_not_bound, naming it
      expect(bound.status, bound.error).toBe('completed')
      expect(unbound.status).toBe('failed')
      expect(stepError(unbound, 'findStatement')).toMatch(/^folder_not_bound/)
      expect(stepError(unbound, 'findStatement')).toContain('accountant')

      // WHEN: the operator turns the family off, the binding left in place
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        automations,
        serverFolderEnv({ bank }, { SOVRIUM_COMPUTER_ACCESS: 'off' })
      )
      const off = await runByHand(request, 'find-statement')

      // THEN: the same search fails computer_unavailable
      expect(off.status).toBe('failed')
      expect(stepError(off, 'findStatement')).toMatch(/^computer_unavailable/)
    }
  )

  // The file's ONE @regression: one step per criterion. Two boots: the server
  // with the family on and every folder of the walks bound, then the same app
  // with the family off.
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-SEARCH-REGRESSION: a run finds files by name in a granted folder, and nowhere else',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      await test.step('APP-AUTOMATION-ACTION-COMPUTER-SEARCH-007: a templated folder is refused, a query accepted', async () => {
        const [refused, accepted] = await Promise.all([
          validateApp(
            refusedAtelierNordApp('find-for-caller', [
              {
                name: 'findStatement',
                type: 'computer',
                operator: 'search',
                props: { folder: '{{trigger.data.folder}}', query: 'statement' },
              },
            ])
          ),
          validateApp(
            refusedAtelierNordApp('find-for-caller', [
              {
                name: 'findStatement',
                type: 'computer',
                operator: 'search',
                props: { folder: 'bank', query: 'statement {{trigger.data.month}}' },
              },
            ])
          ),
        ])
        expect(accepted.exitCode, accepted.text).toBe(0)
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('never a path')
      })

      const bank = await makePersonFolder('bank', {
        'Relevé Novembre 2026.pdf': statement('2026-11'),
        'archive/2025/RELEVE-novembre-2025.csv': statement('2025-11'),
        'Relevé Octobre 2026.pdf': statement('2026-10'),
        'novembre-notes.txt': 'Ask the accountant about the URSSAF line.\n',
        '.~lock.Relevé Novembre 2026.pdf#': 'camille,MacBook,2026-12-01\n',
      })
      await changedOn(bank, 'archive/2025/RELEVE-novembre-2025.csv', '2025-12-02')
      await changedOn(bank, 'Relevé Novembre 2026.pdf', '2026-12-01')
      const statements = await makePersonFolder('statements', {
        'statement-2026-11.PDF': statement('2026-11'),
        'statement-2026-11.csv': statement('2026-11'),
        'statement-2026-11-annotated.xlsx': 'PK\u0003\u0004 annotated workbook',
      })
      const scans = await makePersonFolder(
        'scans',
        Object.fromEntries(
          Array.from({ length: 120 }, (_, n) => [
            `receipt-december-${String(n + 1).padStart(3, '0')}.jpg`,
            `scan ${String(n + 1)}`,
          ])
        )
      )
      for (let n = 1; n <= 120; n += 1) {
        const when = new Date(Date.UTC(2026, 0, 1) + n * 86_400_000)
        await utimes(
          join(scans.path, `receipt-december-${String(n).padStart(3, '0')}.jpg`),
          when,
          when
        )
      }
      const privatePapers = await makePersonFolder('private', {
        'statement-payroll-2026-11.pdf': 'salary statement, Camille Martin, 3 950 EUR net\n',
      })
      const shared = await makePersonFolder('shared-bank', {
        'statement-2026-11.pdf': statement('2026-11'),
      })
      await symlink(privatePapers.path, join(shared.path, 'shared'))
      await symlink(
        join(privatePapers.path, 'statement-payroll-2026-11.pdf'),
        join(shared.path, 'statement-payroll-link.pdf')
      )
      const buried = Array.from({ length: 80 }, (_, n) => `y${String(n)}`).join('/')
      const archive = await makePersonFolder('archive', {
        'contract-lefevre-2024.pdf': '%PDF-1.7\ncontract 2024\n%%EOF\n',
        [`${buried}/contract-lefevre-2019.pdf`]: '%PDF-1.7\ncontract 2019\n%%EOF\n',
      })
      const automations = [
        searching('find-november', { folder: 'bank', query: '{{trigger.data.words}}' }),
        searching('find-typed', {
          folder: 'statements',
          query: 'statement 2026-11',
          fileTypes: ['pdf', 'csv'],
        }),
        searching('find-words', { folder: 'statements', query: '{{trigger.data.words}}' }),
        searching('find-receipts', { folder: 'scans', query: 'receipt december' }),
        searching('find-linked', { folder: 'shared-bank', query: 'statement' }),
        searching('find-contract', { folder: 'archive', query: 'contract lefevre' }),
        searching('find-for-accountant', { folder: 'accountant', query: 'statement' }),
      ]
      const env = serverFolderEnv({ bank, statements, scans, 'shared-bank': shared, archive })
      await bootDesk({ startServerWithSchema, createAuthenticatedAdmin }, automations, env)

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-SEARCH-001: every word of the query, case and accents ignored, newest first', async () => {
        const run = await runByHand(request, 'find-november', { words: 'releve novembre' })
        expect(run.status, run.error).toBe('completed')
        const output = searchOutput(run)
        expect(output.results.map((result) => result.path)).toEqual([
          'Relevé Novembre 2026.pdf',
          'archive/2025/RELEVE-novembre-2025.csv',
        ])
        expect(output.total).toBe(2)
        expect(output.stoppedEarly).toBe(false)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-SEARCH-002: only the extensions fileTypes names', async () => {
        const run = await runByHand(request, 'find-typed')
        expect(run.status, run.error).toBe('completed')
        expect(
          searchOutput(run)
            .results.map((result) => result.name)
            .toSorted()
        ).toEqual(['statement-2026-11.PDF', 'statement-2026-11.csv'])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-SEARCH-003: a first window, the true total and more', async () => {
        const run = await runByHand(request, 'find-receipts')
        const output = searchOutput(run)
        expect(output.results.length).toBeLessThan(120)
        expect(output.results[0]?.name).toBe('receipt-december-120.jpg')
        expect(output.total).toBe(120)
        expect(output.more).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-SEARCH-004: nothing behind a link', async () => {
        const run = await runByHand(request, 'find-linked')
        const output = searchOutput(run)
        expect(output.results.map((result) => result.path)).toEqual(['statement-2026-11.pdf'])
        expect(JSON.stringify(output)).not.toContain(privatePapers.realPath)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-SEARCH-005: a walk past the depth bound says it stopped early', async () => {
        const output = searchOutput(await runByHand(request, 'find-contract'))
        expect(output.results.map((result) => result.name)).toEqual(['contract-lefevre-2024.pdf'])
        expect(output.stoppedEarly).toBe(true)
        expect(output.stoppedBy).toBe('depth')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-SEARCH-006: no match is an empty list, and success', async () => {
        const missing = await runByHand(request, 'find-words', { words: 'statement 2026-12' })
        expect(missing.status, missing.error).toBe('completed')
        expect(searchOutput(missing)).toEqual(
          expect.objectContaining({ results: [], total: 0, more: false })
        )
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-SEARCH-008: an unbound folder, then the family off', async () => {
        const unbound = await runByHand(request, 'find-for-accountant')
        expect(stepError(unbound, 'findStatement')).toMatch(/^folder_not_bound/)
        await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin },
          automations,
          serverFolderEnv({ bank }, { SOVRIUM_COMPUTER_ACCESS: 'off' })
        )
        const off = await runByHand(request, 'find-november', { words: 'releve' })
        expect(stepError(off, 'findStatement')).toMatch(/^computer_unavailable/)
      })
    }
  )
})
