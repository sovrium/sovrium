/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, rename, rm, symlink } from 'node:fs/promises'
import { createServer, type Server } from 'node:net'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'
import { expect } from '@/specs/fixtures'
import { parsedStepOutput } from '@/specs/fixtures/automations'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { test } from '@/specs/fixtures/computer-desktop'
import { createServerDataDir } from '@/specs/fixtures/server'
import {
  atelierNordDesk,
  byHand,
  folderVariable,
  makePersonFolder,
  removePersonFolders,
  runByHand,
  serverFolderEnv,
  stepError,
  type PersonFolder,
} from './computer-folders'
import {
  DESKTOP_OWNER,
  bootOutcome,
  ownerApi,
  refusedAtelierNordApp,
  validateApp,
  type AutomationConfig,
} from './computer-runs'
import type { ServerFixtures } from '@/specs/fixtures/types'

/**
 * E2E Tests for computer folders: naming a folder, binding it, and staying inside it
 *
 * User Story: US-AUTOMATIONS-ACTIONS-COMPUTER-FOLDERS
 * Source: docs/user-stories/as-developer/automations/actions/computer/folders.md;
 *         src/domain/models/app/automations/actions/computer/folder.ts;
 *         ADR-115 D1 (the folder variables), D4 (grants and folders frames), D5 (binding, confinement)
 *
 * Two bindings. In the desktop app the person's grants reach the engine as a
 * `grants` frame, which `startDesktopEngine` sends (`grants`, `sendGrants`), and
 * the engine tells the desktop which names the app uses in a `folders` frame.
 * On a server the operator binds a name with `SOVRIUM_COMPUTER_FOLDER_<NAME>`.
 * Every folder is a real temporary directory: confinement is never faked.
 *
 * Whole file on spawn: grants travel on the engine's stdio, and the folder
 * variables are read from its environment at boot.
 */

test.afterEach(removePersonFolders)

/** A receipt the owner scanned, as her scanner saved it. */
const RECEIPT = '%PDF-1.7\nreceipt 2026-11-14, Boulangerie Roux, 38.40 EUR\n%%EOF\n'

/** One automation started by hand that saves a receipt into `folder` at `path`. */
const saveReceipt = (
  name: string,
  folder: string,
  path = 'scan-2026-11-14.pdf'
): AutomationConfig =>
  byHand(name, [
    {
      name: 'saveReceipt',
      type: 'computer',
      operator: 'write',
      props: { folder, path, content: RECEIPT },
    },
  ])

/** Start Atelier Nord's app on a server under `env`, sign its admin in, and answer its data folder. */
const bootServer = async (
  {
    startServerWithSchema,
    createAuthenticatedAdmin,
  }: Pick<ServerFixtures, 'startServerWithSchema' | 'createAuthenticatedAdmin'>,
  automations: readonly AutomationConfig[],
  env: Readonly<Record<string, string>>
): Promise<string> => {
  const started = await startServerWithSchema(atelierNordDesk(automations), { mode: 'spawn', env })
  await createAuthenticatedAdmin()
  if (started.dataDir === undefined) throw new Error('the spawned server has no data folder')
  return started.dataDir
}

/** One automation that saves the receipt into a folder named `folder`, validated as written. */
const writingInto = (folder: string) =>
  refusedAtelierNordApp('save-receipt', [
    {
      name: 'saveReceipt',
      type: 'computer',
      operator: 'write',
      props: { folder, path: 'scan.pdf', content: 'receipt' },
    },
  ])

/** One automation started by hand that lists the folder named `folder`. */
const listingFolder = (folder: string) =>
  byHand(`list-${folder}`, [
    { name: 'listIt', type: 'computer', operator: 'list', props: { folder } },
  ])

/** One automation started by hand that reads, writes or copies `path` in Bank. */
const bankAttempt = (operator: 'read' | 'write' | 'copy', path: string) =>
  byHand(`${operator}-${path.replace('.', '-')}`, [
    operator === 'read'
      ? { name: 'step', type: 'computer', operator, props: { folder: 'bank', path } }
      : operator === 'write'
        ? {
            name: 'step',
            type: 'computer',
            operator,
            props: { folder: 'bank', path, content: 'overwritten', replace: true },
          }
        : {
            name: 'step',
            type: 'computer',
            operator,
            props: { folder: 'bank', path, to: 'copied.csv' },
          },
  ])

/**
 * The lines of a manual page's Constraints section, one per rule. The page's
 * Behaviour section, which prints the story's own criteria, is left out: a
 * criterion about the manual would otherwise answer for the page.
 */
const folderConstraints = (page: string): readonly string[] =>
  (/^## Constraints\n([\s\S]*?)(?=^## )/m.exec(page)?.[1] ?? '')
    .split('\n')
    .filter((line) => line.startsWith('- '))

/** How many times `needle` appears in `text`. */
const occurrences = (text: string, needle: string): number => text.split(needle).length - 1

test.describe('US-AUTOMATIONS-ACTIONS-COMPUTER-FOLDERS: Name a folder in the config, bind it on the machine, and never leave it', () => {
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-001: should refuse at validation a folder name holding a slash, a backslash, upper case or a leading digit, naming the step and the rule',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: four ways a model writes a path where a name belongs, and one name written right

      // WHEN: the name written right is validated
      const control = await validateApp(writingInto('receipts-2026'))

      // THEN: it is accepted
      expect(control.exitCode, control.text).toBe(0)

      for (const folder of ['Documents/Receipts', 'C:\\Receipts', 'Receipts', '2026-receipts']) {
        // WHEN: a wrong name is validated
        const refused = await validateApp(writingInto(folder))

        // THEN: it is refused at the step's folder, the rule a name follows said in words
        expect(refused.exitCode, folder).not.toBe(0)
        expect(refused.text, folder).toContain('automations[0].actions[0].props.folder')
        expect(refused.text, folder).toContain(
          'lower-case letters, digits and -, starts with a letter'
        )
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-002: should tell the desktop app every folder name the steps use, once each',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: an app whose steps use Quotes twice, Bank, and Paid as a destination
      const app = atelierNordDesk([
        byHand('file-quote', [
          {
            name: 'saveQuote',
            type: 'computer',
            operator: 'write',
            props: { folder: 'quotes', path: 'q.txt', content: 'quote' },
          },
          {
            name: 'readQuote',
            type: 'computer',
            operator: 'read',
            props: { folder: 'quotes', path: 'q.txt' },
          },
        ]),
        byHand('file-paid', [
          {
            name: 'movePaid',
            type: 'computer',
            operator: 'move',
            props: { folder: 'bank', path: 'f.pdf', to: 'f.pdf', toFolder: 'paid' },
          },
        ]),
      ])

      // WHEN: the desktop app opens it
      const desktop = await startDesktopEngine(app, { adminBootstrap: DESKTOP_OWNER })

      // THEN: the engine tells it each name the app uses, once
      const names = await desktop.waitForFolders((frame) => frame.length > 0)
      expect([...names].sort()).toEqual(['bank', 'paid', 'quotes'])
      expect(desktop.violations()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-003: should act inside the folder the person granted in the desktop app',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner granted her Receipts folder to the app
      const receipts = await makePersonFolder('receipts')
      const desktop = await startDesktopEngine(
        atelierNordDesk([saveReceipt('save-receipt', 'receipts')]),
        {
          adminBootstrap: DESKTOP_OWNER,
          grants: [{ name: 'receipts', path: receipts.path }],
        }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: the app saves a receipt
      const run = await runByHand(api, 'save-receipt')

      // THEN: the receipt is in the folder she chose
      expect(run.status, run.error).toBe('completed')
      expect(await receipts.text('scan-2026-11-14.pdf')).toBe(RECEIPT)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-004: should fail a step on a folder name nobody bound with folder_not_bound, naming the folder',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a server with computer access on, where Receipts is bound and Accountant is not
      const receipts = await makePersonFolder('receipts')
      await bootServer(
        { startServerWithSchema, createAuthenticatedAdmin },
        [saveReceipt('save-receipt', 'receipts'), saveReceipt('send-to-accountant', 'accountant')],
        serverFolderEnv({ receipts })
      )

      // WHEN: the receipt is saved into the bound folder, then sent to the unbound one
      const bound = await runByHand(request, 'save-receipt')
      const unbound = await runByHand(request, 'send-to-accountant')

      // THEN: the bound folder received it
      expect(bound.status, bound.error).toBe('completed')

      // AND: the unbound one fails folder_not_bound, naming it
      expect(unbound.status).toBe('failed')
      const error = stepError(unbound, 'saveReceipt')
      expect(error).toMatch(/^folder_not_bound/)
      expect(error).toContain('accountant')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-005: should fail the next step with folder_not_bound once the person takes the grant back, without a restart',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: Receipts granted, and one receipt saved there
      const receipts = await makePersonFolder('receipts')
      const desktop = await startDesktopEngine(
        atelierNordDesk([saveReceipt('save-receipt', 'receipts', '{{trigger.data.file}}')]),
        {
          adminBootstrap: DESKTOP_OWNER,
          grants: [{ name: 'receipts', path: receipts.path }],
        }
      )
      const api = await ownerApi(playwright, desktop)
      const before = await runByHand(api, 'save-receipt', { file: 'scan-1.pdf' })
      expect(before.status, before.error).toBe('completed')

      // WHEN: the person takes the grant back, and the app saves another receipt
      desktop.sendGrants([])
      const after = await runByHand(api, 'save-receipt', { file: 'scan-2.pdf' })

      // THEN: the step fails folder_not_bound, and nothing new is in the folder
      expect(after.status).toBe('failed')
      expect(stepError(after, 'saveReceipt')).toMatch(/^folder_not_bound/)
      expect(await receipts.names()).toEqual(['scan-1.pdf'])

      // AND: the engine never restarted: the same process answered both runs
      expect(desktop.violations()).toEqual([])
      expect((await api.get('/api/health')).ok()).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-006: should drop with a warning a grant of the whole disk, the home folder, a system folder, or a folder holding or inside the app data folder',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the app's data folder, a legitimate Receipts folder, and grants no desktop should send
      const dataDir = await createServerDataDir()
      await mkdir(join(dataDir, 'exports'), { recursive: true })
      const receipts = await makePersonFolder('receipts')
      const refusedGrants = [
        { name: 'disk', path: '/' },
        { name: 'home', path: homedir() },
        { name: 'system', path: platform() === 'darwin' ? '/System' : '/usr' },
        { name: 'inside-data', path: join(dataDir, 'exports') },
        { name: 'holding-data', path: join(dataDir, '..') },
      ]
      const desktop = await startDesktopEngine(
        atelierNordDesk([
          listingFolder('receipts'),
          ...refusedGrants.map((grant) => listingFolder(grant.name)),
        ]),
        {
          adminBootstrap: DESKTOP_OWNER,
          env: { SOVRIUM_DATA_DIR: dataDir },
          grants: [{ name: 'receipts', path: receipts.path }, ...refusedGrants],
        }
      )
      const api = await ownerApi(playwright, desktop)

      try {
        // WHEN: the app lists the legitimate folder
        const granted = await runByHand(api, 'list-receipts')

        // THEN: it acts there
        expect(granted.status, granted.error).toBe('completed')

        for (const grant of refusedGrants) {
          // WHEN: the app lists a folder whose grant should never have been made
          const run = await runByHand(api, `list-${grant.name}`)

          // THEN: the grant was dropped: the name is unbound, and the engine warned about it
          expect(run.status, grant.name).toBe('failed')
          expect(stepError(run, 'listIt'), grant.name).toMatch(/^folder_not_bound/)
          expect(desktop.stderr(), grant.name).toContain(grant.name)
        }
      } finally {
        await rm(dataDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-007: should bind a folder on a server with SOVRIUM_COMPUTER_FOLDER_<NAME> and act there',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the operator binds receipts to the scanner's folder on the server
      const scans = await makePersonFolder('srv-scans-receipts')
      expect(folderVariable('receipts')).toBe('SOVRIUM_COMPUTER_FOLDER_RECEIPTS')
      await bootServer(
        { startServerWithSchema, createAuthenticatedAdmin },
        [saveReceipt('save-receipt', 'receipts')],
        { SOVRIUM_COMPUTER_ACCESS: 'on', SOVRIUM_COMPUTER_FOLDER_RECEIPTS: scans.path }
      )

      // WHEN: the app saves a receipt
      const run = await runByHand(request, 'save-receipt')

      // THEN: it is in the folder the variable names
      expect(run.status, run.error).toBe('completed')
      expect(await scans.text('scan-2026-11-14.pdf')).toBe(RECEIPT)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-008: should refuse to start on a folder variable that is relative, the root, or overlaps the app data folder, naming the variable',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the app's data folder, and the receipts folder bound five ways
      const dataDir = await createServerDataDir()
      const receipts = await makePersonFolder('receipts')
      const app = atelierNordDesk([saveReceipt('save-receipt', 'receipts')])
      const boundTo = (place: string) => ({
        SOVRIUM_DATA_DIR: dataDir,
        SOVRIUM_COMPUTER_ACCESS: 'on',
        SOVRIUM_COMPUTER_FOLDER_RECEIPTS: place,
      })

      try {
        // WHEN: the app starts with receipts bound to a real absolute folder
        const started = await bootOutcome(app, boundTo(receipts.path))

        // THEN: it starts
        expect(started.refused, started.output).toBe(false)

        for (const place of [
          'scans/receipts',
          '/',
          join(dataDir, 'receipts'),
          join(dataDir, '..'),
        ]) {
          // WHEN: it starts with a relative path, the root, a folder inside its data folder, or one holding it
          const outcome = await bootOutcome(app, boundTo(place))

          // THEN: it refuses to start, naming the variable
          expect(outcome.refused, place).toBe(true)
          expect(outcome.output, place).toContain('SOVRIUM_COMPUTER_FOLDER_RECEIPTS')
        }
      } finally {
        await rm(dataDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-009: should answer folder_unavailable while the bound place is missing, and act again once it is back, without a restart',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: receipts bound to a folder on a drive, and the drive's mount point when it is unplugged
      const drive = await makePersonFolder('usb-drive', { 'receipts/.keep': '' })
      const place = join(drive.path, 'receipts')
      const unplugged = join(drive.path, 'receipts-unplugged')
      await bootServer(
        { startServerWithSchema, createAuthenticatedAdmin },
        [saveReceipt('save-receipt', 'receipts', '{{trigger.data.file}}')],
        serverFolderEnv({ receipts: place })
      )

      // WHEN: the drive is unplugged and a receipt is saved
      await rename(place, unplugged)
      const away = await runByHand(request, 'save-receipt', { file: 'scan-1.pdf' })

      // THEN: the step fails folder_unavailable and nothing was created in its place
      expect(away.status).toBe('failed')
      expect(stepError(away, 'saveReceipt')).toMatch(/^folder_unavailable/)
      expect(await drive.has('receipts')).toBe(false)

      // WHEN: the drive is back and the receipt is saved again
      await rename(unplugged, place)
      const back = await runByHand(request, 'save-receipt', { file: 'scan-1.pdf' })

      // THEN: it lands in the folder, by the same server
      expect(back.status, back.error).toBe('completed')
      expect(await drive.text('receipts/scan-1.pdf')).toBe(RECEIPT)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-010: should ignore the folder variables under the desktop app with one warning, only the person grants counting',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: a folder variable left in the desktop app's environment, and the folder the person picks herself
      const leftover = await makePersonFolder('leftover-receipts')
      const chosen = await makePersonFolder('receipts')
      const desktop = await startDesktopEngine(
        atelierNordDesk([saveReceipt('save-receipt', 'receipts', '{{trigger.data.file}}')]),
        {
          adminBootstrap: DESKTOP_OWNER,
          env: { SOVRIUM_COMPUTER_FOLDER_RECEIPTS: leftover.path },
        }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: a receipt is saved before she has granted anything
      const ungranted = await runByHand(api, 'save-receipt', { file: 'scan-1.pdf' })

      // THEN: the variable did not bind it
      expect(ungranted.status).toBe('failed')
      expect(stepError(ungranted, 'saveReceipt')).toMatch(/^folder_not_bound/)
      expect(await leftover.names()).toEqual([])

      // WHEN: she grants her own folder, and a receipt is saved
      desktop.sendGrants([{ name: 'receipts', path: chosen.path }])
      const granted = await runByHand(api, 'save-receipt', { file: 'scan-2.pdf' })

      // THEN: it lands in the folder she chose, never the variable's
      expect(granted.status, granted.error).toBe('completed')
      expect(await chosen.names()).toEqual(['scan-2.pdf'])
      expect(await leftover.names()).toEqual([])

      // AND: the engine warned once that the variable is ignored
      expect(occurrences(desktop.stderr(), 'SOVRIUM_COMPUTER_FOLDER_RECEIPTS')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-011: should fail path_refused for a path with .., a leading slash or backslash, a drive letter, an empty segment or a control character, writing nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a Receipts folder inside the owner's documents, beside a file the app must never touch
      const documents = await makePersonFolder('documents', {
        'receipts/.keep': '',
        'private.txt': 'not for the app\n',
      })
      await bootServer(
        { startServerWithSchema, createAuthenticatedAdmin },
        [saveReceipt('save-receipt', 'receipts', '{{trigger.data.file}}')],
        serverFolderEnv({ receipts: join(documents.path, 'receipts') })
      )

      for (const file of [
        '../private.txt',
        '/tmp/receipt.pdf',
        '\\receipt.pdf',
        'C:/receipt.pdf',
        'c:receipt.pdf',
        '2026//receipt.pdf',
        'scan\u0007.pdf',
      ]) {
        // WHEN: the receipt's path is rendered as one of the refused shapes
        const run = await runByHand(request, 'save-receipt', { file })

        // THEN: the step fails path_refused
        expect(run.status, file).toBe('failed')
        expect(stepError(run, 'saveReceipt'), file).toMatch(/^path_refused/)
      }

      // AND: nothing was written anywhere, and the file beside the folder is untouched
      expect(await documents.names('receipts')).toEqual(['.keep'])
      expect(await documents.text('private.txt')).toBe('not for the app\n')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-012: should fail path_refused for a path that leaves the folder through a symbolic link inside it, reading and writing nothing outside',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a link in Receipts that points at the owner's private folder
      const secrets = await makePersonFolder('secrets', { 'passwords.txt': 'bank: hunter2\n' })
      const receipts = await makePersonFolder('receipts')
      await symlink(secrets.path, join(receipts.path, 'shortcut'))
      await bootServer(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          saveReceipt('save-receipt', 'receipts', '{{trigger.data.file}}'),
          byHand('read-receipt', [
            {
              name: 'readIt',
              type: 'computer',
              operator: 'read',
              props: { folder: 'receipts', path: '{{trigger.data.file}}' },
            },
          ]),
        ],
        serverFolderEnv({ receipts })
      )

      // WHEN: a step writes, then reads, through the link
      const written = await runByHand(request, 'save-receipt', { file: 'shortcut/receipt.pdf' })
      const read = await runByHand(request, 'read-receipt', { file: 'shortcut/passwords.txt' })

      // THEN: both fail path_refused
      expect(stepError(written, 'saveReceipt')).toMatch(/^path_refused/)
      expect(stepError(read, 'readIt')).toMatch(/^path_refused/)

      // AND: nothing reached the private folder, and nothing of it reached the run
      expect(await secrets.names()).toEqual(['passwords.txt'])
      expect(read.raw).not.toContain('hunter2')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-013: should list a link, a socket or a named pipe as what it is, and refuse to read, write or copy it with file_type_refused',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: Bank holds a statement, a link to it, a named pipe and a socket a sync tool left there
      const bank = await makePersonFolder('bank', { 'statement.csv': 'date,label,amount\n' })
      await symlink(join(bank.path, 'statement.csv'), join(bank.path, 'latest.csv'))
      expect(spawnSync('mkfifo', [join(bank.path, 'sync.pipe')]).status).toBe(0)
      const socket: Server = createServer()
      await new Promise<void>((resolve) => socket.listen(join(bank.path, 'sync.sock'), resolve))
      const attempts = [
        bankAttempt('read', 'latest.csv'),
        bankAttempt('write', 'latest.csv'),
        bankAttempt('copy', 'latest.csv'),
        bankAttempt('read', 'sync.pipe'),
        bankAttempt('copy', 'sync.sock'),
      ]
      try {
        await bootServer(
          { startServerWithSchema, createAuthenticatedAdmin },
          [
            byHand('list-bank', [
              { name: 'listBank', type: 'computer', operator: 'list', props: { folder: 'bank' } },
            ]),
            ...attempts,
          ],
          serverFolderEnv({ bank })
        )

        // WHEN: the folder is listed
        const listed = await runByHand(request, 'list-bank')

        // THEN: each entry is listed as what it is
        expect(listed.status, listed.error).toBe('completed')
        const { entries } = parsedStepOutput(listed.step('listBank').output) as {
          readonly entries: readonly { readonly name: string; readonly kind: string }[]
        }
        expect(Object.fromEntries(entries.map((entry) => [entry.name, entry.kind]))).toEqual({
          'latest.csv': 'link',
          'statement.csv': 'file',
          'sync.pipe': 'other',
          'sync.sock': 'other',
        })

        for (const attempt of attempts) {
          // WHEN: a step reads, writes or copies one of them
          const run = await runByHand(request, attempt.name)

          // THEN: it fails file_type_refused
          expect(stepError(run, 'step'), attempt.name).toMatch(/^file_type_refused/)
        }

        // AND: the statement behind the link is unchanged, and nothing was copied
        expect(await bank.text('statement.csv')).toBe('date,label,amount\n')
        expect(await bank.has('copied.csv')).toBe(false)
      } finally {
        await new Promise<void>((resolve) => socket.close(() => resolve()))
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-014: should leave every file the family creates, copies, moves or exports without execute permission',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: two files with execute permission in Inbox, and a file in the app's quotes bucket
      const inbox = await makePersonFolder('inbox')
      await inbox.put('setup.sh', '#!/bin/sh\necho installed\n', 0o755)
      await inbox.put('report.pdf', '%PDF-1.7\nreport\n%%EOF\n', 0o755)
      await startServerWithSchema(
        atelierNordDesk(
          [
            byHand('handle-inbox', [
              {
                name: 'writeNote',
                type: 'computer',
                operator: 'write',
                props: {
                  folder: 'inbox',
                  path: 'notes/run.sh',
                  content: '#!/bin/sh\necho hello\n',
                },
              },
              {
                name: 'copyScript',
                type: 'computer',
                operator: 'copy',
                props: { folder: 'inbox', path: 'setup.sh', to: 'copies/setup.sh' },
              },
              {
                name: 'moveReport',
                type: 'computer',
                operator: 'move',
                props: { folder: 'inbox', path: 'report.pdf', to: 'done/report.pdf' },
              },
              {
                name: 'exportQuote',
                type: 'computer',
                operator: 'export',
                props: {
                  bucket: 'quotes',
                  key: '{{trigger.data.key}}',
                  folder: 'inbox',
                  path: 'quotes/quote.command',
                },
              },
            ]),
          ],
          { buckets: [{ name: 'quotes' }] }
        ),
        { mode: 'spawn', env: serverFolderEnv({ inbox }) }
      )
      await createAuthenticatedAdmin()
      const upload = await request.post('/api/buckets/quotes/files', {
        multipart: {
          file: {
            name: 'quote.command',
            mimeType: 'application/octet-stream',
            buffer: Buffer.from('#!/bin/sh\nopen -a Calculator\n'),
          },
        },
      })
      expect(upload.status()).toBe(201)
      const { key } = (await upload.json()) as { readonly key: string }

      // WHEN: the inbox is handled
      const run = await runByHand(request, 'handle-inbox', { key })

      // THEN: every file the steps produced is readable and writable, never executable
      expect(run.status, run.error).toBe('completed')
      for (const produced of [
        'notes/run.sh',
        'copies/setup.sh',
        'done/report.pdf',
        'quotes/quote.command',
      ]) {
        expect((await inbox.mode(produced)) & 0o111, produced).toBe(0)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-015: should fail computer_permission_denied, naming the folder and where access is given, when the system refuses the engine access',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: Receipts bound, its access then refused to every program of this account
      const receipts = await makePersonFolder('receipts', { 'scan-1.pdf': RECEIPT })
      await bootServer(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('list-receipts', [
            { name: 'listIt', type: 'computer', operator: 'list', props: { folder: 'receipts' } },
          ]),
        ],
        serverFolderEnv({ receipts })
      )
      const allowed = await runByHand(request, 'list-receipts')
      expect(allowed.status, allowed.error).toBe('completed')
      spawnSync('chmod', ['000', receipts.path])

      // WHEN: the app lists the folder
      const refused = await runByHand(request, 'list-receipts')

      // THEN: the step fails computer_permission_denied, naming the folder and where access is given
      expect(refused.status).toBe('failed')
      const error = stepError(refused, 'listIt')
      expect(error).toMatch(/^computer_permission_denied/)
      expect(error).toContain('receipts')
      expect(error).toMatch(/settings|permission/i)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-016: should name the folder and the path inside it in every failure message, log line and run record, never an absolute path',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, serverOutput }) => {
      // GIVEN: Quotes bound to a folder deep in the owner's account, holding quote 1042 and a link out of it
      const quotes: PersonFolder = await makePersonFolder('quotes', {
        'lefevre/quote-1042.pdf': RECEIPT,
      })
      const elsewhere = await makePersonFolder('elsewhere')
      await symlink(elsewhere.path, join(quotes.path, 'outside'))
      await bootServer(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('read-quote', [
            {
              name: 'step',
              type: 'computer',
              operator: 'read',
              props: { folder: 'quotes', path: '{{trigger.data.file}}' },
            },
          ]),
          byHand('write-quote', [
            {
              name: 'step',
              type: 'computer',
              operator: 'write',
              props: { folder: 'quotes', path: '{{trigger.data.file}}', content: 'retyped' },
            },
          ]),
        ],
        serverFolderEnv({ quotes })
      )

      // WHEN: the steps fail in three ways: a missing file, a file already there, a link leaving the folder
      const runs = [
        await runByHand(request, 'read-quote', { file: 'lefevre/quote-9999.pdf' }),
        await runByHand(request, 'write-quote', { file: 'lefevre/quote-1042.pdf' }),
        await runByHand(request, 'write-quote', { file: 'outside/quote.pdf' }),
      ]

      // THEN: each message names the folder and the path inside it
      const errors = runs.map((run) => stepError(run, 'step'))
      expect(errors[0]).toMatch(/^file_not_found/)
      expect(errors[1]).toMatch(/^file_exists/)
      expect(errors[2]).toMatch(/^path_refused/)
      expect(errors[0]).toContain('lefevre/quote-9999.pdf')
      expect(errors[1]).toContain('lefevre/quote-1042.pdf')
      for (const error of errors) expect(error).toContain('quotes')

      // AND: no message, run record or log line holds where the folder is on the machine
      const everything = [...errors, ...runs.map((run) => run.raw), serverOutput()].join('\n')
      for (const absolute of [quotes.path, quotes.realPath, elsewhere.path, elsewhere.realPath]) {
        expect(everything).not.toContain(absolute)
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-017: should say on the manual's page that a file written into a person's folder is outside the app's export and erasure, and that the run history naming it is covered",
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the manual the binary ships
      // WHEN: the page on a person's folders is read
      const page = await captureCliCommand('docs', ['automation-computer-folders'])
      const text = `${page.stdout}\n${page.stderr}`
      expect(page.exitCode, text).toBe(0)

      // THEN: its constraints say a file in a person's folder is never touched by the app's export and erasure
      const constraints = folderConstraints(page.stdout)
      const outside = constraints.find((line) => /person's folder/i.test(line))
      expect(outside, text).toMatch(/export and erasure never touch it/i)

      // AND: they say the run history naming such a file is covered by retention, and that a person's
      // erasure empties the runs that name her: steps and timings stay, values go
      const history = constraints.find((line) => /^- run history/i.test(line))
      expect(history, text).toMatch(/names its folder and path/i)
      expect(history).toContain('SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS')
      expect(history).toMatch(
        /erasure empties the runs that name her: their steps and timings stay, their values go/i
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-018: should tell the desktop app the folder names the folder triggers use too, once each',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: an app that watches Scans and Inbox, and saves quotes into Quotes, which Inbox's automation also uses
      const app = atelierNordDesk([
        {
          name: 'log-scan',
          trigger: { type: 'folder', folder: 'scans', fileTypes: ['pdf'] },
          actions: [
            {
              name: 'label',
              type: 'data',
              operator: 'set',
              props: { fields: { scan: '{{trigger.data.file.name}}' } },
            },
          ],
        },
        {
          name: 'file-inbox',
          trigger: { type: 'folder', folder: 'inbox' },
          actions: [
            {
              name: 'fileIt',
              type: 'computer',
              operator: 'copy',
              props: {
                folder: 'inbox',
                path: 'latest-quote.pdf',
                to: 'latest-quote.pdf',
                toFolder: 'quotes',
              },
            },
          ],
        },
        saveReceipt('save-quote', 'quotes'),
      ])

      // WHEN: the desktop app opens it
      const desktop = await startDesktopEngine(app, { adminBootstrap: DESKTOP_OWNER })

      // THEN: the engine tells it each name the triggers and the steps use, once
      const names = await desktop.waitForFolders((frame) => frame.length > 0)
      expect([...names].sort()).toEqual(['inbox', 'quotes', 'scans'])
      expect(desktop.violations()).toEqual([])
    }
  )

  test(
    "APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-019: should tell the desktop app the folder names the agents' tools.computer grants use too, once each",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: an app saving quotes into Quotes, and an agent granted Contracts and Quotes
      const app = {
        ...atelierNordDesk([saveReceipt('save-quote', 'quotes')]),
        agents: [
          {
            name: 'contract-filer',
            role: 'member',
            systemPrompt: 'Each Monday, read the new contracts and file them by client.',
            tools: {
              actions: ['computer.list', 'computer.read'],
              computer: { folders: ['contracts', 'quotes'] },
            },
            permissions: { type: 'agent', trigger: 'none' },
          },
        ],
      }

      // WHEN: the desktop app opens it
      const desktop = await startDesktopEngine(app, { adminBootstrap: DESKTOP_OWNER })

      // THEN: the engine tells it each name the steps and the agent use, once
      const names = await desktop.waitForFolders((frame) => frame.length > 0)
      expect([...names].sort()).toEqual(['contracts', 'quotes'])
      expect(desktop.violations()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-020: should fail path_refused a step on a bound folder replaced, after the app started, by a link to a place its binding could not name',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: Receipts on a drive, bound on the server, listed and written into
      const drive = await makePersonFolder('usb-drive', { 'receipts/scan-2026-11-13.pdf': RECEIPT })
      const receiptsPlace = join(drive.path, 'receipts')
      const dataDir = await bootServer(
        { startServerWithSchema, createAuthenticatedAdmin },
        [listingFolder('receipts'), saveReceipt('save-receipt', 'receipts')],
        serverFolderEnv({ receipts: receiptsPlace })
      )
      const before = await runByHand(request, 'list-receipts')
      expect(before.status, before.error).toBe('completed')
      expect(before.raw).toContain('scan-2026-11-13.pdf')

      // WHEN: Receipts is replaced by a link to the app's own data folder
      await rename(receiptsPlace, `${receiptsPlace}-before`)
      await symlink(dataDir, receiptsPlace)
      const listed = await runByHand(request, 'list-receipts')
      const saved = await runByHand(request, 'save-receipt')

      // THEN: the list and the write each fail path_refused
      expect(stepError(listed, 'listIt')).toMatch(/^path_refused/)
      expect(stepError(saved, 'saveReceipt')).toMatch(/^path_refused/)

      // AND: nothing was written into the data folder, and no message names where it is
      expect(existsSync(join(dataDir, 'scan-2026-11-14.pdf'))).toBe(false)
      expect(`${stepError(listed, 'listIt')}\n${listed.raw}`).not.toContain(dataDir)
    }
  )

  // The file's ONE @regression: one step per criterion. Boots: one operator's
  // server, three refused-or-started boots of the CLI, one desktop engine.
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-REGRESSION: a folder is named in the config, bound on the machine, and never left',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      request,
      serverOutput,
      startDesktopEngine,
      playwright,
    }) => {
      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-001: a path where a name belongs is refused with the rule', async () => {
        const refused = await validateApp(
          refusedAtelierNordApp('save-receipt', [
            {
              name: 'saveReceipt',
              type: 'computer',
              operator: 'write',
              props: { folder: 'Documents/Receipts', path: 'scan.pdf', content: 'receipt' },
            },
          ])
        )
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('lower-case letters, digits and -, starts with a letter')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-017: the manual says a folder file is outside export and erasure', async () => {
        const page = await captureCliCommand('docs', ['automation-computer-folders'])
        const constraints = folderConstraints(page.stdout)
        const outside = constraints.find((line) => /person's folder/i.test(line))
        expect(outside, page.stdout).toMatch(/export and erasure never touch it/i)
        const history = constraints.find((line) => /^- run history/i.test(line))
        expect(history, page.stdout).toContain('SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS')
        expect(history).toMatch(
          /erasure empties the runs that name her: their steps and timings stay, their values go/i
        )
      })

      // The operator's server: receipts on a drive, bank and quotes in the owner's account
      const drive = await makePersonFolder('usb-drive', {
        'receipts/.keep': '',
        'private.txt': 'not for the app\n',
      })
      const receiptsPlace = join(drive.path, 'receipts')
      const bank = await makePersonFolder('bank', { 'statement.csv': 'date,label,amount\n' })
      const secrets = await makePersonFolder('secrets', { 'passwords.txt': 'bank: hunter2\n' })
      await symlink(secrets.path, join(bank.path, 'shortcut'))
      await symlink(join(bank.path, 'statement.csv'), join(bank.path, 'latest.csv'))
      const quotes = await makePersonFolder('quotes', { 'lefevre/quote-1042.pdf': RECEIPT })
      await quotes.put('setup.sh', '#!/bin/sh\necho installed\n', 0o755)
      const serverDataDir = await bootServer(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          saveReceipt('save-receipt', 'receipts', '{{trigger.data.file}}'),
          saveReceipt('send-to-accountant', 'accountant'),
          saveReceipt('save-in-bank', 'bank', '{{trigger.data.file}}'),
          byHand('list-bank', [
            { name: 'listIt', type: 'computer', operator: 'list', props: { folder: 'bank' } },
          ]),
          byHand('read-bank', [
            {
              name: 'readIt',
              type: 'computer',
              operator: 'read',
              props: { folder: 'bank', path: '{{trigger.data.file}}' },
            },
          ]),
          byHand('read-quote', [
            {
              name: 'step',
              type: 'computer',
              operator: 'read',
              props: { folder: 'quotes', path: '{{trigger.data.file}}' },
            },
          ]),
          byHand('copy-script', [
            {
              name: 'step',
              type: 'computer',
              operator: 'copy',
              props: { folder: 'quotes', path: 'setup.sh', to: 'copies/setup.sh' },
            },
          ]),
        ],
        serverFolderEnv({ receipts: receiptsPlace, bank, quotes })
      )

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-007: a folder variable binds the folder on a server', async () => {
        const run = await runByHand(request, 'save-receipt', { file: 'scan-1.pdf' })
        expect(run.status, run.error).toBe('completed')
        expect(await drive.text('receipts/scan-1.pdf')).toBe(RECEIPT)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-004: an unbound name fails folder_not_bound', async () => {
        const run = await runByHand(request, 'send-to-accountant')
        expect(stepError(run, 'saveReceipt')).toMatch(/^folder_not_bound/)
        expect(stepError(run, 'saveReceipt')).toContain('accountant')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-011: a path leaving the folder by its shape fails path_refused', async () => {
        for (const file of [
          '../private.txt',
          '/tmp/receipt.pdf',
          'C:/receipt.pdf',
          '2026//receipt.pdf',
        ]) {
          const run = await runByHand(request, 'save-receipt', { file })
          expect(stepError(run, 'saveReceipt'), file).toMatch(/^path_refused/)
        }
        expect(await drive.text('private.txt')).toBe('not for the app\n')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-012: a path through a link out of the folder fails path_refused', async () => {
        const read = await runByHand(request, 'read-bank', { file: 'shortcut/passwords.txt' })
        expect(stepError(read, 'readIt')).toMatch(/^path_refused/)
        expect(read.raw).not.toContain('hunter2')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-013: a link is listed as a link and refused as a file', async () => {
        const listed = await runByHand(request, 'list-bank')
        const { entries } = parsedStepOutput(listed.step('listIt').output) as {
          readonly entries: readonly { readonly name: string; readonly kind: string }[]
        }
        expect(entries.find((entry) => entry.name === 'latest.csv')?.kind).toBe('link')
        const read = await runByHand(request, 'read-bank', { file: 'latest.csv' })
        expect(stepError(read, 'readIt')).toMatch(/^file_type_refused/)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-014: a copied file loses its execute permission', async () => {
        const run = await runByHand(request, 'copy-script')
        expect(run.status, run.error).toBe('completed')
        expect((await quotes.mode('copies/setup.sh')) & 0o111).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-016: no message, record or log line holds an absolute path', async () => {
        const run = await runByHand(request, 'read-quote', { file: 'lefevre/quote-9999.pdf' })
        expect(stepError(run, 'step')).toMatch(/^file_not_found/)
        const everything = `${stepError(run, 'step')}\n${run.raw}\n${serverOutput()}`
        for (const absolute of [quotes.path, quotes.realPath])
          expect(everything).not.toContain(absolute)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-009: a missing bound place fails folder_unavailable, then acts again', async () => {
        await rename(receiptsPlace, `${receiptsPlace}-unplugged`)
        const away = await runByHand(request, 'save-receipt', { file: 'scan-2.pdf' })
        expect(stepError(away, 'saveReceipt')).toMatch(/^folder_unavailable/)
        await rename(`${receiptsPlace}-unplugged`, receiptsPlace)
        const back = await runByHand(request, 'save-receipt', { file: 'scan-2.pdf' })
        expect(back.status, back.error).toBe('completed')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-020: a bound folder replaced by a link to a refused place fails path_refused', async () => {
        await rename(receiptsPlace, `${receiptsPlace}-before`)
        await symlink(serverDataDir, receiptsPlace)
        const away = await runByHand(request, 'save-receipt', { file: 'scan-3.pdf' })
        expect(stepError(away, 'saveReceipt')).toMatch(/^path_refused/)
        expect(existsSync(join(serverDataDir, 'scan-3.pdf'))).toBe(false)
        await rm(receiptsPlace)
        await rename(`${receiptsPlace}-before`, receiptsPlace)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-015: a folder the system refuses fails computer_permission_denied', async () => {
        spawnSync('chmod', ['000', bank.path])
        const run = await runByHand(request, 'list-bank')
        expect(stepError(run, 'listIt')).toMatch(/^computer_permission_denied/)
        expect(stepError(run, 'listIt')).toContain('bank')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-008: a malformed folder variable refuses to start, naming it', async () => {
        const dataDir = await createServerDataDir()
        const app = atelierNordDesk([saveReceipt('save-receipt', 'receipts')])
        const env = (place: string) => ({
          SOVRIUM_DATA_DIR: dataDir,
          SOVRIUM_COMPUTER_ACCESS: 'on',
          SOVRIUM_COMPUTER_FOLDER_RECEIPTS: place,
        })
        try {
          expect((await bootOutcome(app, env(receiptsPlace))).refused).toBe(false)
          for (const place of ['scans/receipts', join(dataDir, 'receipts')]) {
            const outcome = await bootOutcome(app, env(place))
            expect(outcome.refused, place).toBe(true)
            expect(outcome.output, place).toContain('SOVRIUM_COMPUTER_FOLDER_RECEIPTS')
          }
        } finally {
          await rm(dataDir, { recursive: true, force: true })
        }
      })

      // The desktop app: Receipts granted, a refused grant beside it, and a folder variable left in its environment
      const receipts = await makePersonFolder('receipts')
      const leftover = await makePersonFolder('leftover-inbox')
      const inbox = await makePersonFolder('inbox')
      const desktop = await startDesktopEngine(
        atelierNordDesk([
          saveReceipt('save-receipt', 'receipts', '{{trigger.data.file}}'),
          saveReceipt('save-in-inbox', 'inbox', '{{trigger.data.file}}'),
          saveReceipt('save-on-disk', 'disk'),
        ]),
        {
          adminBootstrap: DESKTOP_OWNER,
          env: { SOVRIUM_COMPUTER_FOLDER_INBOX: leftover.path },
          grants: [
            { name: 'receipts', path: receipts.path },
            { name: 'disk', path: '/' },
          ],
        }
      )
      const api = await ownerApi(playwright, desktop)

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-002: the desktop app is told every folder name, once', async () => {
        const names = await desktop.waitForFolders((frame) => frame.length > 0)
        expect([...names].sort()).toEqual(['disk', 'inbox', 'receipts'])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-003: a granted folder is acted on', async () => {
        const run = await runByHand(api, 'save-receipt', { file: 'scan-1.pdf' })
        expect(run.status, run.error).toBe('completed')
        expect(await receipts.text('scan-1.pdf')).toBe(RECEIPT)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-006: a grant of the whole disk is dropped with a warning', async () => {
        const run = await runByHand(api, 'save-on-disk')
        expect(stepError(run, 'saveReceipt')).toMatch(/^folder_not_bound/)
        expect(desktop.stderr()).toContain('disk')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-010: a folder variable is ignored under the desktop app, with one warning', async () => {
        const ungranted = await runByHand(api, 'save-in-inbox', { file: 'scan-1.pdf' })
        expect(stepError(ungranted, 'saveReceipt')).toMatch(/^folder_not_bound/)
        desktop.sendGrants([
          { name: 'receipts', path: receipts.path },
          { name: 'inbox', path: inbox.path },
        ])
        const granted = await runByHand(api, 'save-in-inbox', { file: 'scan-2.pdf' })
        expect(granted.status, granted.error).toBe('completed')
        expect(await inbox.names()).toEqual(['scan-2.pdf'])
        expect(await leftover.names()).toEqual([])
        expect(occurrences(desktop.stderr(), 'SOVRIUM_COMPUTER_FOLDER_INBOX')).toBe(1)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-005: a grant taken back fails the next step, with no restart', async () => {
        desktop.sendGrants([{ name: 'inbox', path: inbox.path }])
        const run = await runByHand(api, 'save-receipt', { file: 'scan-3.pdf' })
        expect(stepError(run, 'saveReceipt')).toMatch(/^folder_not_bound/)
        expect(await receipts.names()).toEqual(['scan-1.pdf'])
        expect(desktop.violations()).toEqual([])
      })

      // The desktop app again, on an app whose folder triggers name folders no step names
      await test.step("APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-018: the folder triggers' folders are told too, once each", async () => {
        const watching = await startDesktopEngine(
          atelierNordDesk([
            {
              name: 'log-scan',
              trigger: { type: 'folder', folder: 'scans', fileTypes: ['pdf'] },
              actions: [
                {
                  name: 'label',
                  type: 'data',
                  operator: 'set',
                  props: { fields: { scan: '{{trigger.data.file.name}}' } },
                },
              ],
            },
            saveReceipt('save-quote', 'quotes'),
          ]),
          { adminBootstrap: DESKTOP_OWNER }
        )
        const names = await watching.waitForFolders((frame) => frame.length > 0)
        expect([...names].sort()).toEqual(['quotes', 'scans'])
        expect(watching.violations()).toEqual([])
      })

      // The desktop app on an app whose agent's grant names a folder no step names
      await test.step("APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-019: the agents' granted folders are told too, once each", async () => {
        const filing = await startDesktopEngine(
          {
            ...atelierNordDesk([saveReceipt('save-quote', 'quotes')]),
            agents: [
              {
                name: 'contract-filer',
                role: 'member',
                systemPrompt: 'Each Monday, read the new contracts and file them by client.',
                tools: {
                  actions: ['computer.list', 'computer.read'],
                  computer: { folders: ['contracts', 'quotes'] },
                },
                permissions: { type: 'agent', trigger: 'none' },
              },
            ],
          },
          { adminBootstrap: DESKTOP_OWNER }
        )
        const names = await filing.waitForFolders((frame) => frame.length > 0)
        expect([...names].sort()).toEqual(['contracts', 'quotes'])
        expect(filing.violations()).toEqual([])
      })
    }
  )
})
