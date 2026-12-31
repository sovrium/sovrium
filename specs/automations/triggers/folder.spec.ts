/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/computer-desktop'
import {
  byHand,
  makePersonFolder,
  removePersonFolders,
  runByHand,
  serverFolderEnv,
  stepError,
} from '../actions/computer/computer-folders'
import {
  DESKTOP_OWNER,
  ownerApi,
  validateApp,
  type AutomationConfig,
} from '../actions/computer/computer-runs'
import {
  RUN_WITHIN_MS,
  atelierNordBooks,
  expectRunFor,
  folderRunsOf,
  handledPathsOf,
  onFileIn,
  receiptPdf,
  runCountFor,
  writeInBursts,
} from './folder-trigger'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'

/**
 * E2E Tests for the `folder` trigger: start a run when a file finishes arriving
 * in a granted folder
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-FOLDER
 * Source: docs/user-stories/as-developer/automations/triggers/folder.md;
 *         src/domain/models/app/automations/trigger/folder.ts;
 *         ADR-115 D2 (unbound, unavailable, off), D6 (anyone may start it), D7 (the scan is the truth);
 *         DEC-1911 (when a folder is first looked at; the rows left out of this file)
 *
 * The folder is a real temporary directory. On a server the operator binds it
 * with `SOVRIUM_COMPUTER_FOLDER_RECEIPTS`; in the desktop app the person grants
 * it (`startDesktopEngine`'s `grants`, `sendGrants`). A run is read off the runs
 * API, its trigger data naming the file.
 *
 * Every spec here passes on the engine's own look-again alone: none needs the
 * operating system's change events, which a saturated `fseventsd` delivers late
 * or not at all on a loaded machine (ADR-115 D7). Each absence is read after a later
 * file's run has appeared, so the folder was demonstrably looked at again.
 *
 * When the folder is first looked at (DEC-1911): a folder bound when the app
 * starts is read before the app answers; a folder granted while it runs is read
 * when the grant is applied, before a step can use it. A file written after
 * that is never taken for one already there.
 *
 * Whole file on spawn: the folder variables and `SOVRIUM_COMPUTER_ACCESS` are
 * read from the engine's environment at boot, and a restart is a real stop.
 */

test.afterEach(removePersonFolders)

/** Start Atelier Nord's books on a server with Receipts bound, and sign its admin in. */
const bootBooks = async (
  {
    startServerWithSchema,
    createAuthenticatedAdmin,
  }: Pick<ServerFixtures, 'startServerWithSchema' | 'createAuthenticatedAdmin'>,
  automations: readonly AutomationConfig[],
  env: Readonly<Record<string, string>>,
  options: { readonly databaseEngine?: 'postgres' | 'sqlite' } = {}
) => {
  const started = await startServerWithSchema(atelierNordBooks(automations), {
    mode: 'spawn',
    env,
    ...options,
  })
  await createAuthenticatedAdmin()
  return started
}

/** Stop the server by its PID, as the person quitting the app does, and wait until it is gone. */
const stopServer = async (pid: number | undefined): Promise<void> => {
  if (pid === undefined) throw new Error('the spawned server has no PID to stop')
  process.kill(pid, 'SIGTERM')
  await expect
    .poll(
      () => {
        try {
          process.kill(pid, 0)
          return 'running'
        } catch {
          return 'stopped'
        }
      },
      { message: `the server ${String(pid)} stopped`, timeout: 20_000 }
    )
    .toBe('stopped')
}

/** The password the auth fixtures give an account they create. */
const OWNER_PASSWORD = 'TestPassword123!'

/** How many lines of the engine's output carry `code` and name `subject` (a folder, an automation). */
const warningsNaming = (output: string, code: string, subject: string): number =>
  output.split('\n').filter((line) => line.includes(code) && line.includes(subject)).length

/** An app whose one automation, `automation`, has `trigger` and `steps`, validated as written. */
const folderTriggered = (
  automation: string,
  trigger: Readonly<Record<string, unknown>>,
  steps: readonly Readonly<Record<string, unknown>>[]
): object => ({
  name: 'atelier-nord',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [{ name: automation, trigger, actions: steps }],
})

/** The files `automation`'s record of handled files names, in name order (the look marker left out). */
const recordedFilesOf = async (
  executeQuery: ExecuteQueryFn,
  automation: string
): Promise<readonly string[]> =>
  (
    await executeQuery(
      `SELECT path FROM system.automation_folder_files WHERE automation_name = $1 AND path <> '' ORDER BY path`,
      [automation]
    )
  ).rows.map((row) => String(row['path']))

/** A step listing Receipts, the simplest a folder trigger may start. */
const LIST_RECEIPTS = {
  name: 'listIt',
  type: 'computer',
  operator: 'list',
  props: { folder: 'receipts' },
} as const

/** `log-receipt` on a folder trigger of `folder` (and `fileTypes`), starting {@link LIST_RECEIPTS}. */
const withTrigger = (folder: string, fileTypes?: readonly string[]): object =>
  folderTriggered(
    'log-receipt',
    { type: 'folder', folder, ...(fileTypes === undefined ? {} : { fileTypes }) },
    [LIST_RECEIPTS]
  )

/** `file-scan`, on Scans, filing each arriving scan into Processed (replacing or not). */
const onScans = (replace: boolean): object =>
  folderTriggered('file-scan', { type: 'folder', folder: 'scans' }, [fileScanStep(replace)])

/** A step filing the arriving scan under its own name in Processed, replacing or not. */
const fileScanStep = (replace: boolean) => ({
  name: 'fileScan',
  type: 'computer',
  operator: 'move',
  props: {
    folder: 'scans',
    path: '{{trigger.data.file.path}}',
    to: 'processed/{{trigger.data.file.name}}',
    ...(replace ? { replace: true } : {}),
  },
})

test.describe('US-AUTOMATIONS-TRIGGERS-FOLDER: Start a run when a file finishes arriving in a granted folder', () => {
  // A run comes within a minute (the product's promise), and several specs restart the engine.
  test.describe.configure({ timeout: 240_000 })

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-001: should start one run for a file written into a granted folder, its trigger data naming the folder, the path, the name, the extension, the size and the modification time',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: Receipts bound on the server, and an automation logging each receipt that lands there
      const receipts = await makePersonFolder('receipts')
      await bootBooks(
        { startServerWithSchema, createAuthenticatedAdmin },
        [onFileIn('log-receipt', 'receipts')],
        serverFolderEnv({ receipts })
      )

      // WHEN: the scanner saves a receipt into Receipts
      const scan = receiptPdf('Boulangerie Roux', '38.40')
      await receipts.put('scan-2026-11-14.pdf', scan)
      const { mtime } = await stat(join(receipts.path, 'scan-2026-11-14.pdf'))

      // THEN: within a minute, one run is started for it, its trigger data naming the file
      const runs = await expectRunFor(request, 'log-receipt', 'scan-2026-11-14.pdf')
      expect(runs).toHaveLength(1)
      expect(runs[0]?.triggerType).toBe('folder')
      expect(runs[0]?.file).toEqual({
        folder: 'receipts',
        path: 'scan-2026-11-14.pdf',
        name: 'scan-2026-11-14.pdf',
        extension: 'pdf',
        size: Buffer.byteLength(scan),
        modifiedAt: expect.any(String),
      })
      expect(
        Math.abs(Date.parse(String(runs[0]?.file?.modifiedAt)) - mtime.getTime())
      ).toBeLessThan(1000)

      // AND: the run did the work: the expense is logged under the receipt's name
      await expect
        .poll(async () => (await executeQuery('SELECT receipt FROM expenses')).rows)
        .toEqual([{ receipt: 'scan-2026-11-14.pdf' }])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-002: should start one run for a file written in several bursts, once its size and modification time stop changing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: Receipts bound, and the automation logging each receipt
      const receipts = await makePersonFolder('receipts')
      await bootBooks(
        { startServerWithSchema, createAuthenticatedAdmin },
        [onFileIn('log-receipt', 'receipts')],
        serverFolderEnv({ receipts })
      )

      // WHEN: a large statement is copied in four bursts, two seconds apart
      const chunks = [
        '%PDF-1.7\n',
        'statement November 2026, page 1 of 3\n'.repeat(400),
        'statement November 2026, page 2 of 3\n'.repeat(400),
        'statement November 2026, page 3 of 3\n%%EOF\n',
      ]
      await writeInBursts(receipts.path, 'statement-2026-11.pdf', chunks, 2000)
      const fullSize = chunks.reduce((total, chunk) => total + Buffer.byteLength(chunk), 0)

      // THEN: one run is started for it, and it saw the whole file
      const runs = await expectRunFor(request, 'log-receipt', 'statement-2026-11.pdf')
      expect(runs.map((run) => run.file?.size)).toEqual([fullSize])

      // AND: once a later receipt has its run, the statement still has exactly one
      await receipts.put('scan-2026-11-15.pdf', receiptPdf('Café Lune', '6.20'))
      await expectRunFor(request, 'log-receipt', 'scan-2026-11-15.pdf')
      expect(await runCountFor(request, 'log-receipt', 'statement-2026-11.pdf')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-003: should start one more run for a file changed after its run, and never a second run for the same version',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a receipt already handled once
      const receipts = await makePersonFolder('receipts')
      await bootBooks(
        { startServerWithSchema, createAuthenticatedAdmin },
        [onFileIn('log-receipt', 'receipts')],
        serverFolderEnv({ receipts })
      )
      const first = receiptPdf('Garage Morel', '212.00')
      await receipts.put('invoice-garage.pdf', first)
      await expectRunFor(request, 'log-receipt', 'invoice-garage.pdf')

      // WHEN: the owner rescans it, corrected, under the same name
      const corrected = receiptPdf('Garage Morel', '221.00 (corrected)')
      await receipts.put('invoice-garage.pdf', corrected)

      // THEN: a second run is started, for the new version
      await expect
        .poll(() => runCountFor(request, 'log-receipt', 'invoice-garage.pdf'), {
          timeout: RUN_WITHIN_MS,
        })
        .toBe(2)
      const sizes = (await folderRunsOf(request, 'log-receipt'))
        .filter((run) => run.file?.path === 'invoice-garage.pdf')
        .map((run) => run.file?.size)
      expect(sizes).toEqual([Buffer.byteLength(first), Buffer.byteLength(corrected)])

      // AND: left unchanged while another receipt is handled, it is never run a third time
      await receipts.put('scan-2026-11-16.pdf', receiptPdf('Pharmacie Bel', '12.90'))
      await expectRunFor(request, 'log-receipt', 'scan-2026-11-16.pdf')
      expect(await runCountFor(request, 'log-receipt', 'invoice-garage.pdf')).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-004: should start a run for a .PDF file and none for a .txt file when fileTypes is [pdf]',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an automation that logs PDF receipts only
      const receipts = await makePersonFolder('receipts')
      await bootBooks(
        { startServerWithSchema, createAuthenticatedAdmin },
        [onFileIn('log-receipt', 'receipts', { fileTypes: ['pdf'] })],
        serverFolderEnv({ receipts })
      )

      // WHEN: a note and a receipt whose extension the scanner wrote in capitals land in Receipts
      await receipts.put('notes-for-accountant.txt', 'Ask about the van lease.\n')
      await receipts.put('SCAN-0042.PDF', receiptPdf('Quincaillerie Vidal', '54.10'))

      // THEN: the receipt starts its run, its extension as written
      const runs = await expectRunFor(request, 'log-receipt', 'SCAN-0042.PDF')
      expect(runs.map((run) => run.file?.extension)).toEqual(['PDF'])

      // AND: once a later receipt has its run too, the note has started none
      await receipts.put('scan-0043.pdf', receiptPdf('Quincaillerie Vidal', '8.00'))
      await expectRunFor(request, 'log-receipt', 'scan-0043.pdf')
      expect(await handledPathsOf(request, 'log-receipt')).toEqual([
        'SCAN-0042.PDF',
        'scan-0043.pdf',
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-005: should start no run for a file in a subfolder, a hidden file, a partial download or a removed file',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: Receipts bound, and one receipt already handled
      const receipts = await makePersonFolder('receipts')
      await bootBooks(
        { startServerWithSchema, createAuthenticatedAdmin },
        [onFileIn('log-receipt', 'receipts')],
        serverFolderEnv({ receipts })
      )
      await receipts.put('scan-2026-11-20.pdf', receiptPdf('Librairie Page', '19.00'))
      await expectRunFor(request, 'log-receipt', 'scan-2026-11-20.pdf')

      // WHEN: a file lands in a subfolder, the system leaves hidden files, a download is half done,
      //       an Office lock file appears, and the handled receipt is removed
      await receipts.put('2025/scan-2025-12-31.pdf', receiptPdf('Librairie Page', '7.50'))
      await receipts.put('.DS_Store', 'Bud1')
      await receipts.put('._scan-2026-11-20.pdf', 'Mac OS X companion')
      await receipts.put('statement-2026-11.pdf.crdownload', '%PDF-1.7\npartial')
      await receipts.put('~$budget.xlsx', 'lock')
      await rm(join(receipts.path, 'scan-2026-11-20.pdf'))

      // THEN: once a later receipt has its run, none of them started one
      await receipts.put('scan-2026-11-21.pdf', receiptPdf('Librairie Page', '11.00'))
      await expectRunFor(request, 'log-receipt', 'scan-2026-11-21.pdf')
      expect(await handledPathsOf(request, 'log-receipt')).toEqual([
        'scan-2026-11-20.pdf',
        'scan-2026-11-21.pdf',
      ])

      // AND: removing a file undid nothing in the app: its expense is still logged
      expect((await executeQuery('SELECT receipt FROM expenses ORDER BY id')).rows).toEqual([
        { receipt: 'scan-2026-11-20.pdf' },
        { receipt: 'scan-2026-11-21.pdf' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-006: should start one run for each file that arrived while the app was stopped, and none for a file already handled',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, signIn, request }) => {
      // GIVEN: a receipt handled before the owner quits the app
      const receipts = await makePersonFolder('receipts')
      const automations = [onFileIn('log-receipt', 'receipts')]
      const env = serverFolderEnv({ receipts })
      const first = await startServerWithSchema(atelierNordBooks(automations), {
        mode: 'spawn',
        env,
      })
      const admin = await createAuthenticatedAdmin()
      await receipts.put('scan-2026-11-24.pdf', receiptPdf('Boulangerie Roux', '4.80'))
      await expectRunFor(request, 'log-receipt', 'scan-2026-11-24.pdf')
      await stopServer(first.pid)

      // WHEN: two receipts are scanned while the app is closed, and it is opened again
      await receipts.put('scan-2026-11-25.pdf', receiptPdf('Boulangerie Roux', '5.10'))
      await receipts.put('scan-2026-11-26.pdf', receiptPdf('Primeur Sol', '23.40'))
      await startServerWithSchema(atelierNordBooks(automations), { mode: 'spawn', env })
      await signIn({ email: admin.user.email, password: OWNER_PASSWORD })

      // THEN: each of them starts one run
      await expectRunFor(request, 'log-receipt', 'scan-2026-11-25.pdf')
      await expectRunFor(request, 'log-receipt', 'scan-2026-11-26.pdf')

      // AND: the receipt handled before the stop is not run again
      expect((await handledPathsOf(request, 'log-receipt')).toSorted()).toEqual([
        'scan-2026-11-24.pdf',
        'scan-2026-11-25.pdf',
        'scan-2026-11-26.pdf',
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-007: should start no run and warn once naming the folder when it is not granted, and once granted without a restart, start none for the files already there and one for each file arriving afterwards',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the app in the desktop app, its trigger on Receipts, which the person has not chosen yet,
      //        and a manual automation listing Receipts to tell when the grant is applied
      const receipts = await makePersonFolder('receipts', {
        'scan-2026-10-01.pdf': receiptPdf('Boulangerie Roux', '3.90'),
        'scan-2026-10-02.pdf': receiptPdf('Boulangerie Roux', '4.20'),
      })
      const desktop = await startDesktopEngine(
        atelierNordBooks([
          onFileIn('log-receipt', 'receipts'),
          byHand('list-receipts', [
            { name: 'listIt', type: 'computer', operator: 'list', props: { folder: 'receipts' } },
          ]),
        ]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)

      // THEN: the app started, with one warning naming the folder
      expect((await api.get('/api/health')).ok()).toBe(true)
      expect(warningsNaming(desktop.stderr(), 'folder_not_bound', 'receipts')).toBe(1)

      // WHEN: the person chooses her Receipts folder, which already holds two receipts
      desktop.sendGrants([{ name: 'receipts', path: receipts.path }])
      const listed = await runByHand(api, 'list-receipts')
      expect(listed.status, stepError(listed, 'listIt')).toBe('completed')

      // AND: a new receipt is scanned into it
      await receipts.put('scan-2026-11-27.pdf', receiptPdf('Primeur Sol', '17.30'))

      // THEN: the new receipt starts its run, without a restart
      await expectRunFor(api, 'log-receipt', 'scan-2026-11-27.pdf')

      // AND: the two receipts already there started none
      expect(await handledPathsOf(api, 'log-receipt')).toEqual(['scan-2026-11-27.pdf'])

      // AND: the folder was warned about once, while it was not granted
      expect(warningsNaming(desktop.stderr(), 'folder_not_bound', 'receipts')).toBe(1)
      expect(desktop.violations()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-008: should pause with one warning when the folder place is missing, and pick up the files present once it is back',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, serverOutput }) => {
      // GIVEN: Receipts on an external drive, bound on the server, and one receipt handled
      const drive = await makePersonFolder('drive')
      const receipts = join(drive.path, 'Receipts')
      const unplugged = join(drive.path, 'Receipts-unplugged')
      await drive.put('Receipts/scan-2026-11-28.pdf', receiptPdf('Boulangerie Roux', '6.00'))
      await bootBooks(
        { startServerWithSchema, createAuthenticatedAdmin },
        [onFileIn('log-receipt', 'receipts')],
        serverFolderEnv({ receipts })
      )
      await drive.put('Receipts/scan-2026-11-29.pdf', receiptPdf('Café Lune', '3.10'))
      await expectRunFor(request, 'log-receipt', 'scan-2026-11-29.pdf')

      // WHEN: the drive is unplugged
      await rename(receipts, unplugged)

      // THEN: the trigger warns once that the folder is unavailable
      await expect
        .poll(() => warningsNaming(serverOutput(), 'folder_unavailable', 'receipts'), {
          timeout: RUN_WITHIN_MS,
        })
        .toBe(1)

      // WHEN: a receipt is scanned onto the drive while it is away, and the drive comes back
      await writeFile(join(unplugged, 'scan-2026-11-30.pdf'), receiptPdf('Primeur Sol', '9.60'))
      await rename(unplugged, receipts)

      // THEN: the receipt present on its return starts its run
      await expectRunFor(request, 'log-receipt', 'scan-2026-11-30.pdf')

      // AND: nothing handled before is run again, and the receipt there before the start started none
      expect(await handledPathsOf(request, 'log-receipt')).toEqual([
        'scan-2026-11-29.pdf',
        'scan-2026-11-30.pdf',
      ])

      // AND: the folder was warned about once, never by its place on the disk
      expect(warningsNaming(serverOutput(), 'folder_unavailable', 'receipts')).toBe(1)
      expect(serverOutput()).not.toContain(drive.realPath)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-009: should start the app with one warning and start no run with the family off',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, serverOutput }) => {
      // GIVEN: Receipts bound on a server whose operator has not turned computer access on
      const receipts = await makePersonFolder('receipts')
      const automations = [onFileIn('log-receipt', 'receipts')]
      const bound = serverFolderEnv({ receipts })
      const off = Object.fromEntries(
        Object.entries(bound).filter(([key]) => key !== 'SOVRIUM_COMPUTER_ACCESS')
      )
      await bootBooks({ startServerWithSchema, createAuthenticatedAdmin }, automations, off)

      // THEN: the app started, with one warning saying the trigger is inert
      expect((await request.get('/api/health')).ok()).toBe(true)
      expect(warningsNaming(serverOutput(), 'computer_unavailable', 'log-receipt')).toBe(1)

      // WHEN: a receipt lands in Receipts
      await receipts.put('scan-2026-12-01.pdf', receiptPdf('Boulangerie Roux', '2.60'))

      // AND: (the control) the operator turns access on and restarts, and another receipt lands
      await startServerWithSchema(atelierNordBooks(automations), { mode: 'spawn', env: bound })
      await receipts.put('scan-2026-12-02.pdf', receiptPdf('Boulangerie Roux', '2.80'))

      // THEN: with access on, the new receipt starts its run, proving the folder and the trigger work
      await expectRunFor(request, 'log-receipt', 'scan-2026-12-02.pdf')

      // AND: the receipt that landed while access was off started none, then or since
      expect(await handledPathsOf(request, 'log-receipt')).toEqual(['scan-2026-12-02.pdf'])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-010: should refuse at validation a folder trigger with an invalid folder name, or a fileTypes entry holding a dot or a slash, saying where and the rule',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a folder trigger written right, starting a step that lists Receipts
      // WHEN: it is validated
      const control = await validateApp(withTrigger('receipts', ['pdf', 'JPG']))

      // THEN: it is accepted
      expect(control.exitCode, control.text).toBe(0)

      // WHEN: a path is written where the folder name belongs
      const path = await validateApp(withTrigger('Documents/Receipts'))

      // THEN: it is refused at the trigger's folder, the name rule said in words
      expect(path.exitCode).not.toBe(0)
      expect(path.text).toContain('["automations"][0]["trigger"]["folder"]')
      expect(path.text).toContain('lower-case letters, digits and -, starts with a letter')

      for (const fileType of ['.pdf', 'pdf/x']) {
        // WHEN: a file type is written with a dot or a slash
        const refused = await validateApp(withTrigger('receipts', [fileType]))

        // THEN: it is refused at that entry, the rule said in words
        expect(refused.exitCode, fileType).not.toBe(0)
        expect(refused.text, fileType).toContain('["automations"][0]["trigger"]["fileTypes"][0]')
        expect(refused.text, fileType).toContain('an extension without the dot')
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-011: should hand a file named with .. and separators to the run as data, and fail path_refused a step building a path from it that leaves the folder',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: Receipts bound, and an automation filing each arriving file under its own name
      const receipts = await makePersonFolder('receipts')
      const outside = await makePersonFolder('outside')
      await bootBooks(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          onFileIn('file-receipt', 'receipts', {
            actions: [
              {
                name: 'fileIt',
                type: 'computer',
                operator: 'copy',
                props: {
                  folder: 'receipts',
                  path: '{{trigger.data.file.path}}',
                  to: 'filed/{{trigger.data.file.name}}',
                },
              },
            ],
          }),
        ],
        serverFolderEnv({ receipts })
      )

      // WHEN: a file whose name a stranger chose, holding .. and backslashes, lands in a shared Receipts
      const hostile = '..\\..\\outside\\invoice.pdf'
      await receipts.put(hostile, receiptPdf('Unknown sender', '999.00'))

      // THEN: it starts its run, the name handed over as data, unchanged
      const [run] = await expectRunFor(request, 'file-receipt', hostile)
      expect(run?.file?.name).toBe(hostile)

      // AND: the step building a path from it fails path_refused, and nothing was written anywhere
      await expect
        .poll(async () => (await folderRunsOf(request, 'file-receipt'))[0]?.status)
        .toBe('failed')
      const detail = await request.get(`/api/automations/runs/${String(run?.id)}`)
      const steps = ((await detail.json()) as { steps?: { name: string; error?: string }[] }).steps
      expect(steps?.find((step) => step.name === 'fileIt')?.error).toMatch(/^path_refused/)
      expect(await receipts.names()).toEqual([hostile])
      expect(await outside.names()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-012: should start one run per automation on the same folder for one file, each keeping its own record of handled files',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, signIn, request }) => {
      // GIVEN: two automations on Receipts: one logs the expense, one archives the scan
      const receipts = await makePersonFolder('receipts')
      const env = serverFolderEnv({ receipts })
      const archive = onFileIn('archive-receipt', 'receipts', {
        actions: [
          {
            name: 'archiveIt',
            type: 'computer',
            operator: 'copy',
            props: {
              folder: 'receipts',
              path: '{{trigger.data.file.path}}',
              to: 'archive/{{trigger.data.file.name}}',
            },
          },
        ],
      })
      await startServerWithSchema(
        atelierNordBooks([onFileIn('log-receipt', 'receipts'), archive]),
        { mode: 'spawn', env }
      )
      const admin = await createAuthenticatedAdmin()

      // WHEN: one receipt lands in Receipts
      await receipts.put('scan-2026-12-03.pdf', receiptPdf('Garage Morel', '88.00'))

      // THEN: each automation starts its own run for it
      await expectRunFor(request, 'log-receipt', 'scan-2026-12-03.pdf')
      await expectRunFor(request, 'archive-receipt', 'scan-2026-12-03.pdf')

      // WHEN: the owner adds a third automation on Receipts and restarts the app
      await startServerWithSchema(
        atelierNordBooks([
          onFileIn('log-receipt', 'receipts'),
          archive,
          onFileIn('notify-accountant', 'receipts'),
        ]),
        { mode: 'spawn', env }
      )
      await signIn({ email: admin.user.email, password: OWNER_PASSWORD })
      await receipts.put('scan-2026-12-04.pdf', receiptPdf('Garage Morel', '41.00'))

      // THEN: every automation starts a run for the receipt arriving after the restart
      for (const automation of ['log-receipt', 'archive-receipt', 'notify-accountant']) {
        await expectRunFor(request, automation, 'scan-2026-12-04.pdf')
      }

      // AND: the new automation keeps its own record: the receipt there before it existed started none for it
      expect(await handledPathsOf(request, 'notify-accountant')).toEqual(['scan-2026-12-04.pdf'])

      // AND: the first two did not run the handled receipt again
      expect(await runCountFor(request, 'log-receipt', 'scan-2026-12-03.pdf')).toBe(1)
      expect(await runCountFor(request, 'archive-receipt', 'scan-2026-12-03.pdf')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-013: should keep the record of handled files in the app own database, the same on SQLite and on PostgreSQL',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, signIn, request }) => {
      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        // GIVEN: Receipts bound on a server running on this database, and one receipt handled
        const receipts = await makePersonFolder(`receipts-${databaseEngine}`)
        const env = serverFolderEnv({ receipts })
        const automations = [onFileIn('log-receipt', 'receipts')]
        const first = await startServerWithSchema(atelierNordBooks(automations), {
          mode: 'spawn',
          env,
          databaseEngine,
          freshDatabase: true,
        })
        const admin = await createAuthenticatedAdmin({
          email: `owner-${databaseEngine}@atelier-nord.example`,
        })
        await receipts.put('scan-2026-12-05.pdf', receiptPdf('Boulangerie Roux', '3.30'))
        await expectRunFor(request, 'log-receipt', 'scan-2026-12-05.pdf')

        // WHEN: the app is stopped, a receipt arrives, and the app starts again on the same database
        await stopServer(first.pid)
        await receipts.put('scan-2026-12-06.pdf', receiptPdf('Boulangerie Roux', '3.60'))
        await startServerWithSchema(atelierNordBooks(automations), {
          mode: 'spawn',
          env,
          databaseEngine,
        })
        await signIn({ email: admin.user.email, password: OWNER_PASSWORD })

        // THEN: the receipt that arrived while stopped starts its run, and the handled one does not run again
        await expectRunFor(request, 'log-receipt', 'scan-2026-12-06.pdf')
        expect(await handledPathsOf(request, 'log-receipt'), databaseEngine).toEqual([
          'scan-2026-12-05.pdf',
          'scan-2026-12-06.pdf',
        ])
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-014: should start no run for a paused automation, and start the runs for the files that arrived meanwhile once it is resumed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: two automations on Receipts, and the archive one paused by the admin
      const receipts = await makePersonFolder('receipts')
      await bootBooks(
        { startServerWithSchema, createAuthenticatedAdmin },
        [onFileIn('log-receipt', 'receipts'), onFileIn('archive-receipt', 'receipts')],
        serverFolderEnv({ receipts })
      )
      expect((await request.post('/api/admin/automations/archive-receipt/pause')).status()).toBe(
        200
      )

      // WHEN: a receipt lands in Receipts
      await receipts.put('scan-2026-12-07.pdf', receiptPdf('Primeur Sol', '15.20'))

      // THEN: the automation not paused starts its run (the control)
      await expectRunFor(request, 'log-receipt', 'scan-2026-12-07.pdf')

      // AND: the paused one starts none, even after another receipt was handled
      await receipts.put('scan-2026-12-08.pdf', receiptPdf('Primeur Sol', '4.40'))
      await expectRunFor(request, 'log-receipt', 'scan-2026-12-08.pdf')
      expect(await handledPathsOf(request, 'archive-receipt')).toEqual([])

      // WHEN: the admin resumes it
      expect((await request.post('/api/admin/automations/archive-receipt/resume')).status()).toBe(
        200
      )

      // THEN: it starts one run for each receipt that arrived while it was paused
      await expectRunFor(request, 'archive-receipt', 'scan-2026-12-07.pdf')
      await expectRunFor(request, 'archive-receipt', 'scan-2026-12-08.pdf')
      expect(await handledPathsOf(request, 'archive-receipt')).toHaveLength(2)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-015: should refuse at validation a folder trigger whose folder holds a template, saying where',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an automation whose trigger folder would be chosen by run data
      const app = folderTriggered(
        'log-receipt',
        { type: 'folder', folder: '{{env.RECEIPTS_FOLDER}}' },
        [LIST_RECEIPTS]
      )

      // WHEN: it is validated
      const refused = await validateApp(app)

      // THEN: it is refused at the trigger's folder: a folder is a name written literally
      expect(refused.exitCode).not.toBe(0)
      expect(refused.text).toContain('["automations"][0]["trigger"]["folder"]')
      expect(refused.text).toContain('it names a folder, never a path to one')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-016: should refuse at validation a step using the arriving file path or name with replace true, naming the automation and the step',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an automation filing each arriving scan under its own name in Processed
      // WHEN: it is validated without replace
      const control = await validateApp(onScans(false))

      // THEN: it is accepted: placing the file under its own name is the one exception
      expect(control.exitCode, control.text).toBe(0)

      // WHEN: the same step says replace: true
      const refused = await validateApp(onScans(true))

      // THEN: it is refused, naming the automation and the step: a stranger's file never replaces the owner's
      expect(refused.exitCode).not.toBe(0)
      expect(refused.text).toContain('file-scan')
      expect(refused.text).toContain('fileScan')
      expect(refused.text).toContain('replace')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-017: should start nothing for a folder replaced, after it was bound, by a link to a place its binding could not name, warning once',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, serverOutput }) => {
      // GIVEN: Receipts and Scans bound on a server, each watched by its own automation, and a receipt handled
      const drive = await makePersonFolder('drive', { 'Receipts/.keep': '' })
      const receipts = join(drive.path, 'Receipts')
      const scans = await makePersonFolder('scans')
      const started = await bootBooks(
        { startServerWithSchema, createAuthenticatedAdmin },
        [onFileIn('log-receipt', 'receipts'), onFileIn('log-scan', 'scans')],
        serverFolderEnv({ receipts, scans })
      )
      await drive.put('Receipts/scan-2026-12-09.pdf', receiptPdf('Boulangerie Roux', '5.20'))
      await expectRunFor(request, 'log-receipt', 'scan-2026-12-09.pdf')
      const dataDir = started.dataDir
      if (dataDir === undefined) throw new Error('the spawned server has no data folder')

      // WHEN: Receipts is replaced by a link to the app's own data folder, and a file lands there
      await rename(receipts, join(drive.path, 'Receipts-before'))
      await symlink(dataDir, receipts)
      await writeFile(join(dataDir, 'scan-2026-12-10.pdf'), receiptPdf('Café Lune', '2.90'))

      // THEN: the trigger warns once that Receipts is unavailable
      await expect
        .poll(() => warningsNaming(serverOutput(), 'folder_unavailable', 'receipts'), {
          timeout: RUN_WITHIN_MS,
        })
        .toBe(1)

      // AND: once a later scan was handled (the folders were looked at again), the file behind the link started nothing
      await scans.put('scan-2026-12-11.pdf', receiptPdf('Primeur Sol', '7.40'))
      await expectRunFor(request, 'log-scan', 'scan-2026-12-11.pdf')
      expect(await handledPathsOf(request, 'log-receipt')).toEqual(['scan-2026-12-09.pdf'])
      expect(serverOutput()).not.toContain(dataDir)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-018: should forget at the next start the record of handled files of an automation the config no longer declares, and keep that of a switched-off automation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, signIn, request, executeQuery }) => {
      // GIVEN: three automations on Receipts, each having handled the same receipt
      const receipts = await makePersonFolder('receipts')
      const env = serverFolderEnv({ receipts })
      const logReceipt = onFileIn('log-receipt', 'receipts')
      const archiveReceipt = onFileIn('archive-receipt', 'receipts')
      const notifyAccountant = onFileIn('notify-accountant', 'receipts')
      await startServerWithSchema(
        atelierNordBooks([logReceipt, archiveReceipt, notifyAccountant]),
        { mode: 'spawn', env }
      )
      const owner = (await createAuthenticatedAdmin()).user.email
      await receipts.put('scan-2026-12-12.pdf', receiptPdf('Garage Morel', '64.00'))
      for (const automation of ['log-receipt', 'archive-receipt', 'notify-accountant']) {
        await expectRunFor(request, automation, 'scan-2026-12-12.pdf')
      }
      expect(await recordedFilesOf(executeQuery, 'archive-receipt')).toContain(
        'scan-2026-12-12.pdf'
      )

      // WHEN: the app starts again on the same database, archive-receipt removed and notify-accountant switched off
      await startServerWithSchema(
        atelierNordBooks([logReceipt, { ...notifyAccountant, enabled: false }]),
        { mode: 'spawn', env }
      )
      await signIn({ email: owner, password: OWNER_PASSWORD })

      // THEN: the removed automation's record is gone, the switched-off one's and the active one's are kept
      expect(await recordedFilesOf(executeQuery, 'archive-receipt')).toEqual([])
      expect(await recordedFilesOf(executeQuery, 'notify-accountant')).toContain(
        'scan-2026-12-12.pdf'
      )
      expect(await recordedFilesOf(executeQuery, 'log-receipt')).toContain('scan-2026-12-12.pdf')

      // WHEN: notify-accountant is switched back on, and a new receipt lands
      await startServerWithSchema(atelierNordBooks([logReceipt, notifyAccountant]), {
        mode: 'spawn',
        env,
      })
      await signIn({ email: owner, password: OWNER_PASSWORD })
      await receipts.put('scan-2026-12-13.pdf', receiptPdf('Garage Morel', '12.00'))

      // THEN: it handles the new receipt, and never the one it had already handled
      await expectRunFor(request, 'notify-accountant', 'scan-2026-12-13.pdf')
      expect(await runCountFor(request, 'notify-accountant', 'scan-2026-12-12.pdf')).toBe(1)
    }
  )

  // The file's ONE @regression: one step per criterion. Boots: the validation
  // refusals first (none), then Atelier Nord's books on Receipts (a stop and a
  // restart on the same database), the PDF-only books, the family off then on,
  // the drive, Receipts replaced by a link, the shared Receipts with a
  // stranger's file, two then three automations on Receipts (then one removed
  // and one switched off, then switched back on), each database engine with a
  // stop and a restart,
  // and one desktop engine. Each absence is read after a later file's run.
  test(
    'APP-AUTOMATION-TRIGGER-FOLDER-REGRESSION: a folder trigger starts a run for each file that finished arriving',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      request,
      executeQuery,
      serverOutput,
      startDesktopEngine,
      playwright,
    }) => {
      // Each boot below starts on an empty database, with a new owner signed in
      const bootFresh = async (
        automations: readonly AutomationConfig[],
        env: Readonly<Record<string, string>>
      ) => {
        await startServerWithSchema(atelierNordBooks(automations), {
          mode: 'spawn',
          env,
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
      }

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-010: refuse a bad folder name or file type', async () => {
        const control = await validateApp(withTrigger('receipts', ['pdf', 'JPG']))
        expect(control.exitCode, control.text).toBe(0)

        const path = await validateApp(withTrigger('Documents/Receipts'))
        expect(path.exitCode).not.toBe(0)
        expect(path.text).toContain('["automations"][0]["trigger"]["folder"]')
        expect(path.text).toContain('lower-case letters, digits and -, starts with a letter')

        const dotted = await validateApp(withTrigger('receipts', ['.pdf']))
        expect(dotted.exitCode).not.toBe(0)
        expect(dotted.text).toContain('["automations"][0]["trigger"]["fileTypes"][0]')
        expect(dotted.text).toContain('an extension without the dot')
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-015: refuse a template as the folder', async () => {
        const refused = await validateApp(
          folderTriggered('log-receipt', { type: 'folder', folder: '{{env.RECEIPTS_FOLDER}}' }, [
            LIST_RECEIPTS,
          ])
        )
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('["automations"][0]["trigger"]["folder"]')
        expect(refused.text).toContain('it names a folder, never a path to one')
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-016: refuse replace on a step placing the arriving file', async () => {
        const control = await validateApp(onScans(false))
        expect(control.exitCode, control.text).toBe(0)
        const refused = await validateApp(onScans(true))
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('file-scan')
        expect(refused.text).toContain('fileScan')
        expect(refused.text).toContain('replace')
      })

      // Boot 1: Atelier Nord's books, Receipts bound, each receipt logged
      const receipts = await makePersonFolder('receipts')
      const books = [onFileIn('log-receipt', 'receipts')]
      const env = serverFolderEnv({ receipts })
      const first = await startServerWithSchema(atelierNordBooks(books), { mode: 'spawn', env })
      const admin = await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-001: a receipt written into Receipts starts one run naming it', async () => {
        const scan = receiptPdf('Boulangerie Roux', '38.40')
        await receipts.put('scan-2026-11-14.pdf', scan)
        const runs = await expectRunFor(request, 'log-receipt', 'scan-2026-11-14.pdf')
        expect(runs).toHaveLength(1)
        expect(runs[0]?.triggerType).toBe('folder')
        expect(runs[0]?.file).toMatchObject({
          folder: 'receipts',
          path: 'scan-2026-11-14.pdf',
          name: 'scan-2026-11-14.pdf',
          extension: 'pdf',
          size: Buffer.byteLength(scan),
        })
        await expect
          .poll(async () => (await executeQuery('SELECT receipt FROM expenses')).rows)
          .toEqual([{ receipt: 'scan-2026-11-14.pdf' }])
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-002: a statement copied in bursts starts one run, whole', async () => {
        const chunks = [
          '%PDF-1.7\n',
          'statement November 2026, page 1 of 2\n'.repeat(400),
          'statement November 2026, page 2 of 2\n%%EOF\n',
        ]
        await writeInBursts(receipts.path, 'statement-2026-11.pdf', chunks, 2000)
        const fullSize = chunks.reduce((total, chunk) => total + Buffer.byteLength(chunk), 0)
        const runs = await expectRunFor(request, 'log-receipt', 'statement-2026-11.pdf')
        expect(runs.map((run) => run.file?.size)).toEqual([fullSize])
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-003: a receipt rescanned starts one more run, never a third', async () => {
        const first = receiptPdf('Garage Morel', '212.00')
        await receipts.put('invoice-garage.pdf', first)
        await expectRunFor(request, 'log-receipt', 'invoice-garage.pdf')
        const corrected = receiptPdf('Garage Morel', '221.00 (corrected)')
        await receipts.put('invoice-garage.pdf', corrected)
        await expect
          .poll(() => runCountFor(request, 'log-receipt', 'invoice-garage.pdf'), {
            timeout: RUN_WITHIN_MS,
          })
          .toBe(2)
        await receipts.put('scan-2026-11-16.pdf', receiptPdf('Pharmacie Bel', '12.90'))
        await expectRunFor(request, 'log-receipt', 'scan-2026-11-16.pdf')
        expect(await runCountFor(request, 'log-receipt', 'invoice-garage.pdf')).toBe(2)
        expect(await runCountFor(request, 'log-receipt', 'statement-2026-11.pdf')).toBe(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-005: a subfolder, a hidden file, a partial download or a removal starts nothing', async () => {
        await receipts.put('2025/scan-2025-12-31.pdf', receiptPdf('Librairie Page', '7.50'))
        await receipts.put('.DS_Store', 'Bud1')
        await receipts.put('statement-2026-12.pdf.crdownload', '%PDF-1.7\npartial')
        await receipts.put('~$budget.xlsx', 'lock')
        await rm(join(receipts.path, 'scan-2026-11-16.pdf'))
        await receipts.put('scan-2026-11-21.pdf', receiptPdf('Librairie Page', '11.00'))
        await expectRunFor(request, 'log-receipt', 'scan-2026-11-21.pdf')
        const handled = await handledPathsOf(request, 'log-receipt')
        for (const ignored of [
          '2025/scan-2025-12-31.pdf',
          'scan-2025-12-31.pdf',
          '.DS_Store',
          'statement-2026-12.pdf.crdownload',
          '~$budget.xlsx',
        ]) {
          expect(handled, ignored).not.toContain(ignored)
        }
        expect(await runCountFor(request, 'log-receipt', 'scan-2026-11-16.pdf')).toBe(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-006: receipts scanned while the app was stopped each start one run', async () => {
        const before = await handledPathsOf(request, 'log-receipt')
        await stopServer(first.pid)
        await receipts.put('scan-2026-11-25.pdf', receiptPdf('Boulangerie Roux', '5.10'))
        await receipts.put('scan-2026-11-26.pdf', receiptPdf('Primeur Sol', '23.40'))
        await startServerWithSchema(atelierNordBooks(books), { mode: 'spawn', env })
        await signIn({ email: admin.user.email, password: OWNER_PASSWORD })
        await expectRunFor(request, 'log-receipt', 'scan-2026-11-25.pdf')
        await expectRunFor(request, 'log-receipt', 'scan-2026-11-26.pdf')
        expect((await handledPathsOf(request, 'log-receipt')).toSorted()).toEqual(
          [...before, 'scan-2026-11-25.pdf', 'scan-2026-11-26.pdf'].toSorted()
        )
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-004: with fileTypes [pdf], a .PDF runs and a .txt does not', async () => {
        const pdfOnly = await makePersonFolder('receipts-pdf')
        await startServerWithSchema(
          atelierNordBooks([onFileIn('log-receipt', 'receipts', { fileTypes: ['pdf'] })]),
          { mode: 'spawn', env: serverFolderEnv({ receipts: pdfOnly }), freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        await pdfOnly.put('notes-for-accountant.txt', 'Ask about the van lease.\n')
        await pdfOnly.put('SCAN-0042.PDF', receiptPdf('Quincaillerie Vidal', '54.10'))
        const runs = await expectRunFor(request, 'log-receipt', 'SCAN-0042.PDF')
        expect(runs.map((run) => run.file?.extension)).toEqual(['PDF'])
        await pdfOnly.put('scan-0043.pdf', receiptPdf('Quincaillerie Vidal', '8.00'))
        await expectRunFor(request, 'log-receipt', 'scan-0043.pdf')
        expect(await handledPathsOf(request, 'log-receipt')).toEqual([
          'SCAN-0042.PDF',
          'scan-0043.pdf',
        ])
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-009: with the family off, one warning and no run', async () => {
        const offFolder = await makePersonFolder('receipts-off')
        const bound = serverFolderEnv({ receipts: offFolder })
        const off = Object.fromEntries(
          Object.entries(bound).filter(([key]) => key !== 'SOVRIUM_COMPUTER_ACCESS')
        )
        const warnedBefore = warningsNaming(serverOutput(), 'computer_unavailable', 'log-receipt')
        await bootFresh(books, off)
        expect((await request.get('/api/health')).ok()).toBe(true)
        expect(
          warningsNaming(serverOutput(), 'computer_unavailable', 'log-receipt') - warnedBefore
        ).toBe(1)
        await offFolder.put('scan-2026-12-01.pdf', receiptPdf('Boulangerie Roux', '2.60'))
        await startServerWithSchema(atelierNordBooks(books), { mode: 'spawn', env: bound })
        await offFolder.put('scan-2026-12-02.pdf', receiptPdf('Boulangerie Roux', '2.80'))
        await expectRunFor(request, 'log-receipt', 'scan-2026-12-02.pdf')
        expect(await handledPathsOf(request, 'log-receipt')).toEqual(['scan-2026-12-02.pdf'])
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-008: an unplugged drive pauses the trigger with one warning, then catches up', async () => {
        const drive = await makePersonFolder('drive')
        const onDrive = join(drive.path, 'Receipts')
        const unplugged = join(drive.path, 'Receipts-unplugged')
        await drive.put('Receipts/scan-2026-11-28.pdf', receiptPdf('Boulangerie Roux', '6.00'))
        const warnedBefore = warningsNaming(serverOutput(), 'folder_unavailable', 'receipts')
        await bootFresh(books, serverFolderEnv({ receipts: onDrive }))
        await drive.put('Receipts/scan-2026-11-29.pdf', receiptPdf('Café Lune', '3.10'))
        await expectRunFor(request, 'log-receipt', 'scan-2026-11-29.pdf')
        await rename(onDrive, unplugged)
        await expect
          .poll(
            () => warningsNaming(serverOutput(), 'folder_unavailable', 'receipts') - warnedBefore,
            { timeout: RUN_WITHIN_MS }
          )
          .toBe(1)
        await writeFile(join(unplugged, 'scan-2026-11-30.pdf'), receiptPdf('Primeur Sol', '9.60'))
        await rename(unplugged, onDrive)
        await expectRunFor(request, 'log-receipt', 'scan-2026-11-30.pdf')
        expect(await handledPathsOf(request, 'log-receipt')).toEqual([
          'scan-2026-11-29.pdf',
          'scan-2026-11-30.pdf',
        ])
        expect(
          warningsNaming(serverOutput(), 'folder_unavailable', 'receipts') - warnedBefore
        ).toBe(1)
        expect(serverOutput()).not.toContain(drive.realPath)
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-017: a folder replaced by a link to a refused place starts nothing, warned once', async () => {
        const moved = await makePersonFolder('drive-moved', { 'Receipts/.keep': '' })
        const onMoved = join(moved.path, 'Receipts')
        const scans = await makePersonFolder('scans')
        const warnedBefore = warningsNaming(serverOutput(), 'folder_unavailable', 'receipts')
        const started = await startServerWithSchema(
          atelierNordBooks([onFileIn('log-receipt', 'receipts'), onFileIn('log-scan', 'scans')]),
          { mode: 'spawn', env: serverFolderEnv({ receipts: onMoved, scans }), freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        await moved.put('Receipts/scan-2026-12-09.pdf', receiptPdf('Boulangerie Roux', '5.20'))
        await expectRunFor(request, 'log-receipt', 'scan-2026-12-09.pdf')
        const dataDir = started.dataDir
        if (dataDir === undefined) throw new Error('the spawned server has no data folder')
        await rename(onMoved, join(moved.path, 'Receipts-before'))
        await symlink(dataDir, onMoved)
        await writeFile(join(dataDir, 'scan-2026-12-10.pdf'), receiptPdf('Café Lune', '2.90'))
        await expect
          .poll(
            () => warningsNaming(serverOutput(), 'folder_unavailable', 'receipts') - warnedBefore,
            { timeout: RUN_WITHIN_MS }
          )
          .toBe(1)
        await scans.put('scan-2026-12-11.pdf', receiptPdf('Primeur Sol', '7.40'))
        await expectRunFor(request, 'log-scan', 'scan-2026-12-11.pdf')
        expect(await handledPathsOf(request, 'log-receipt')).toEqual(['scan-2026-12-09.pdf'])
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-011: a file named with .. reaches the run as data, and its path is refused', async () => {
        const shared = await makePersonFolder('receipts-shared')
        const outside = await makePersonFolder('outside')
        await bootFresh(
          [
            onFileIn('file-receipt', 'receipts', {
              actions: [
                {
                  name: 'fileIt',
                  type: 'computer',
                  operator: 'copy',
                  props: {
                    folder: 'receipts',
                    path: '{{trigger.data.file.path}}',
                    to: 'filed/{{trigger.data.file.name}}',
                  },
                },
              ],
            }),
          ],
          serverFolderEnv({ receipts: shared })
        )
        const hostile = '..\\..\\outside\\invoice.pdf'
        await shared.put(hostile, receiptPdf('Unknown sender', '999.00'))
        const [run] = await expectRunFor(request, 'file-receipt', hostile)
        expect(run?.file?.name).toBe(hostile)
        await expect
          .poll(async () => (await folderRunsOf(request, 'file-receipt'))[0]?.status)
          .toBe('failed')
        const detail = await request.get(`/api/automations/runs/${String(run?.id)}`)
        const steps = ((await detail.json()) as { steps?: { name: string; error?: string }[] })
          .steps
        expect(steps?.find((step) => step.name === 'fileIt')?.error).toMatch(/^path_refused/)
        expect(await shared.names()).toEqual([hostile])
        expect(await outside.names()).toEqual([])
      })

      // Two automations on one Receipts: one logs the expense, one archives the scan
      const together = await makePersonFolder('receipts-together')
      const archive = onFileIn('archive-receipt', 'receipts', {
        actions: [
          {
            name: 'archiveIt',
            type: 'computer',
            operator: 'copy',
            props: {
              folder: 'receipts',
              path: '{{trigger.data.file.path}}',
              to: 'archive/{{trigger.data.file.name}}',
            },
          },
        ],
      })
      const togetherEnv = serverFolderEnv({ receipts: together })
      await startServerWithSchema(
        atelierNordBooks([onFileIn('log-receipt', 'receipts'), archive]),
        {
          mode: 'spawn',
          env: togetherEnv,
          freshDatabase: true,
        }
      )
      const owner = await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-014: a paused automation starts nothing, and catches up once resumed', async () => {
        expect((await request.post('/api/admin/automations/archive-receipt/pause')).status()).toBe(
          200
        )
        await together.put('scan-2026-12-07.pdf', receiptPdf('Primeur Sol', '15.20'))
        await expectRunFor(request, 'log-receipt', 'scan-2026-12-07.pdf')
        await together.put('scan-2026-12-08.pdf', receiptPdf('Primeur Sol', '4.40'))
        await expectRunFor(request, 'log-receipt', 'scan-2026-12-08.pdf')
        expect(await handledPathsOf(request, 'archive-receipt')).toEqual([])
        expect((await request.post('/api/admin/automations/archive-receipt/resume')).status()).toBe(
          200
        )
        await expectRunFor(request, 'archive-receipt', 'scan-2026-12-07.pdf')
        await expectRunFor(request, 'archive-receipt', 'scan-2026-12-08.pdf')
        expect(await handledPathsOf(request, 'archive-receipt')).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-012: each automation on a folder starts its own run and keeps its own record', async () => {
        await together.put('scan-2026-12-03.pdf', receiptPdf('Garage Morel', '88.00'))
        await expectRunFor(request, 'log-receipt', 'scan-2026-12-03.pdf')
        await expectRunFor(request, 'archive-receipt', 'scan-2026-12-03.pdf')
        await startServerWithSchema(
          atelierNordBooks([
            onFileIn('log-receipt', 'receipts'),
            archive,
            onFileIn('notify-accountant', 'receipts'),
          ]),
          { mode: 'spawn', env: togetherEnv }
        )
        await signIn({ email: owner.user.email, password: OWNER_PASSWORD })
        await together.put('scan-2026-12-04.pdf', receiptPdf('Garage Morel', '41.00'))
        for (const automation of ['log-receipt', 'archive-receipt', 'notify-accountant']) {
          await expectRunFor(request, automation, 'scan-2026-12-04.pdf')
        }
        expect(await handledPathsOf(request, 'notify-accountant')).toEqual(['scan-2026-12-04.pdf'])
        expect(await runCountFor(request, 'log-receipt', 'scan-2026-12-03.pdf')).toBe(1)
        expect(await runCountFor(request, 'archive-receipt', 'scan-2026-12-03.pdf')).toBe(1)
      })

      await test.step("APP-AUTOMATION-TRIGGER-FOLDER-018: a removed automation's record is forgotten at the next start, a switched-off one's kept", async () => {
        const logOn = onFileIn('log-receipt', 'receipts')
        const notifyOn = onFileIn('notify-accountant', 'receipts')
        expect(await recordedFilesOf(executeQuery, 'archive-receipt')).toContain(
          'scan-2026-12-04.pdf'
        )
        await startServerWithSchema(atelierNordBooks([logOn, { ...notifyOn, enabled: false }]), {
          mode: 'spawn',
          env: togetherEnv,
        })
        await signIn({ email: owner.user.email, password: OWNER_PASSWORD })
        expect(await recordedFilesOf(executeQuery, 'archive-receipt')).toEqual([])
        expect(await recordedFilesOf(executeQuery, 'notify-accountant')).toContain(
          'scan-2026-12-04.pdf'
        )
        await startServerWithSchema(atelierNordBooks([logOn, notifyOn]), {
          mode: 'spawn',
          env: togetherEnv,
        })
        await signIn({ email: owner.user.email, password: OWNER_PASSWORD })
        await together.put('scan-2026-12-13.pdf', receiptPdf('Garage Morel', '12.00'))
        await expectRunFor(request, 'notify-accountant', 'scan-2026-12-13.pdf')
        expect(await runCountFor(request, 'notify-accountant', 'scan-2026-12-04.pdf')).toBe(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-013: the record of handled files is kept in the app database, on SQLite and on PostgreSQL', async () => {
        for (const databaseEngine of ['sqlite', 'postgres'] as const) {
          const kept = await makePersonFolder(`receipts-${databaseEngine}`)
          const keptEnv = serverFolderEnv({ receipts: kept })
          const started = await startServerWithSchema(atelierNordBooks(books), {
            mode: 'spawn',
            env: keptEnv,
            databaseEngine,
            freshDatabase: true,
          })
          const keeper = await createAuthenticatedAdmin({
            email: `owner-${databaseEngine}@atelier-nord.example`,
          })
          await kept.put('scan-2026-12-05.pdf', receiptPdf('Boulangerie Roux', '3.30'))
          await expectRunFor(request, 'log-receipt', 'scan-2026-12-05.pdf')
          await stopServer(started.pid)
          await kept.put('scan-2026-12-06.pdf', receiptPdf('Boulangerie Roux', '3.60'))
          await startServerWithSchema(atelierNordBooks(books), {
            mode: 'spawn',
            env: keptEnv,
            databaseEngine,
          })
          await signIn({ email: keeper.user.email, password: OWNER_PASSWORD })
          await expectRunFor(request, 'log-receipt', 'scan-2026-12-06.pdf')
          expect(await handledPathsOf(request, 'log-receipt'), databaseEngine).toEqual([
            'scan-2026-12-05.pdf',
            'scan-2026-12-06.pdf',
          ])
        }
      })

      await test.step('APP-AUTOMATION-TRIGGER-FOLDER-007: an ungranted folder warns once, and once granted starts only what arrives afterwards', async () => {
        const granted = await makePersonFolder('receipts-desk', {
          'scan-2026-10-01.pdf': receiptPdf('Boulangerie Roux', '3.90'),
          'scan-2026-10-02.pdf': receiptPdf('Boulangerie Roux', '4.20'),
        })
        const desktop = await startDesktopEngine(
          atelierNordBooks([
            onFileIn('log-receipt', 'receipts'),
            byHand('list-receipts', [
              { name: 'listIt', type: 'computer', operator: 'list', props: { folder: 'receipts' } },
            ]),
          ]),
          { adminBootstrap: DESKTOP_OWNER }
        )
        const api = await ownerApi(playwright, desktop)
        expect((await api.get('/api/health')).ok()).toBe(true)
        expect(warningsNaming(desktop.stderr(), 'folder_not_bound', 'receipts')).toBe(1)
        desktop.sendGrants([{ name: 'receipts', path: granted.path }])
        const listed = await runByHand(api, 'list-receipts')
        expect(listed.status, stepError(listed, 'listIt')).toBe('completed')
        await granted.put('scan-2026-11-27.pdf', receiptPdf('Primeur Sol', '17.30'))
        await expectRunFor(api, 'log-receipt', 'scan-2026-11-27.pdf')
        expect(await handledPathsOf(api, 'log-receipt')).toEqual(['scan-2026-11-27.pdf'])
        expect(warningsNaming(desktop.stderr(), 'folder_not_bound', 'receipts')).toBe(1)
        expect(desktop.violations()).toEqual([])
      })
    }
  )
})
