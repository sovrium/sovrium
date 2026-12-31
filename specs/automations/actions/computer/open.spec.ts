/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@/specs/fixtures'
import { parsedStepOutput } from '@/specs/fixtures/automations'
import { test } from '@/specs/fixtures/computer-desktop'
import {
  atelierNordDesk,
  byHand,
  fromPublicWebhook,
  makePersonFolder,
  removePersonFolders,
  runByHand,
  serverFolderEnv,
  stepError,
} from './computer-folders'
import {
  DESKTOP_OWNER,
  ownerApi,
  refusedAtelierNordApp,
  validateApp,
  type AutomationConfig,
} from './computer-runs'

/**
 * E2E Tests for computer/open
 *
 * User Story: US-AUTOMATIONS-ACTIONS-COMPUTER-OPEN
 * Source: docs/user-stories/as-developer/automations/actions/computer/open.md;
 *         src/domain/models/app/automations/actions/computer/open.ts;
 *         ADR-115 D3 (the desktop app opens it), D4 (the `open` request), D6 (schemes, the document allowlist)
 *
 * The desktop app is played by `startDesktopEngine`: it records each `open` request, answers it,
 * and re-checks its arguments against the desktop's own rules (a request the engine should never
 * have sent is a contract violation). The engine checks the target first, so a refused target
 * never reaches the desktop: each refusal criterion asserts that no `open` request was sent. The
 * real shell's own re-check is held by the shell's own unit tests.
 *
 * Whole file on spawn: every engine is started the way the desktop app starts it.
 */

test.afterEach(removePersonFolders)

/** Maison Lefèvre's signed contract, as the signing flow saved it. */
const SIGNED_CONTRACT = '%PDF-1.7\ncontract 2026, Maison Lefèvre, signed 2026-11-14\n%%EOF\n'

/** One automation started by hand that opens what `props` names. */
const opening = (name: string, props: Record<string, unknown>): AutomationConfig =>
  byHand(name, [{ name: 'openIt', type: 'computer', operator: 'open', props }])

/** An app whose open step `openPortal` takes `props`, validated as written. */
const openPortalWith = (props: Record<string, unknown>) =>
  refusedAtelierNordApp('open-portal', [
    { name: 'openPortal', type: 'computer', operator: 'open', props },
  ])

/** An app a public webhook starts, whose open step `openLink` takes `props`. */
const openLinkWith = (props: Record<string, unknown>) =>
  refusedAtelierNordApp('open-link', [
    { name: 'openLink', type: 'computer', operator: 'open', props },
  ])

/** The `open` requests the desktop app received. */
const openRequests = (desktop: {
  readonly requests: () => readonly {
    readonly op: string
    readonly args: Readonly<Record<string, unknown>>
  }[]
}) => desktop.requests().filter((request) => request.op === 'open')

test.describe('US-AUTOMATIONS-ACTIONS-COMPUTER-OPEN: Open a web page, an email or a document on the owner computer', () => {
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-OPEN-001: should ask the desktop app to open an https address, and succeed once it says it was opened',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner's app opens the tax portal when a declaration is due
      const desktop = await startDesktopEngine(
        atelierNordDesk([
          opening('declaration-due', { url: 'https://portal.impots.example/declarations' }),
        ]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: a declaration is due
      const run = await runByHand(api, 'declaration-due')

      // THEN: the desktop app was asked once to open that address
      const opened = openRequests(desktop)
      expect(opened).toHaveLength(1)
      expect(opened[0]?.args).toEqual({ url: 'https://portal.impots.example/declarations' })

      // AND: the step succeeded with what the engine built from its own request
      expect(run.status, run.error).toBe('completed')
      expect(parsedStepOutput(run.step('openIt').output)).toEqual({ opened: true })
      expect(desktop.violations()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-OPEN-002: should open a mailto address as a new email, refuse another scheme when written, and fail path_refused for one rendered at run time',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: an address written with a scheme open refuses, and one written right
      const written = await validateApp(
        refusedAtelierNordApp('open-file', [
          {
            name: 'openIt',
            type: 'computer',
            operator: 'open',
            props: { url: 'file:///Users/camille/Documents/contract.pdf' },
          },
        ])
      )
      const control = await validateApp(
        refusedAtelierNordApp('open-mail', [
          {
            name: 'openIt',
            type: 'computer',
            operator: 'open',
            props: { url: 'mailto:contact@maison-lefevre.example' },
          },
        ])
      )

      // THEN: the file: address is refused when written, saying which schemes open accepts
      expect(control.exitCode, control.text).toBe(0)
      expect(written.exitCode).not.toBe(0)
      expect(written.text).toContain('http:, https: and mailto:')

      // GIVEN: the app writes to a complaining client, its address rendered from the complaint
      const desktop = await startDesktopEngine(
        atelierNordDesk([opening('client-complains', { url: '{{trigger.data.reply}}' })]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: a complaint comes in from Maison Lefèvre
      const mail = await runByHand(api, 'client-complains', {
        reply: 'mailto:contact@maison-lefevre.example?subject=Your%20order%201042',
      })

      // THEN: a new email to her is opened
      expect(mail.status, mail.error).toBe('completed')
      expect(openRequests(desktop).map((request) => request.args)).toEqual([
        { url: 'mailto:contact@maison-lefevre.example?subject=Your%20order%201042' },
      ])

      for (const reply of [
        'javascript:alert(document.cookie)',
        'file:///etc/passwd',
        'vscode://file/etc/hosts',
      ]) {
        // WHEN: the rendered address has another scheme
        const run = await runByHand(api, 'client-complains', { reply })

        // THEN: the step fails path_refused and the desktop app is never asked
        expect(run.status, reply).toBe('failed')
        expect(stepError(run, 'openIt'), reply).toMatch(/^path_refused/)
      }
      expect(openRequests(desktop)).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-OPEN-003: should open a PDF of a granted folder, naming the folder and the path to the desktop app',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the signed contract in the owner's Contracts folder, which she granted
      const contracts = await makePersonFolder('contracts', {
        'lefevre/contract-2026.pdf': SIGNED_CONTRACT,
      })
      const desktop = await startDesktopEngine(
        atelierNordDesk([
          opening('contract-signed', { folder: 'contracts', path: 'lefevre/contract-2026.pdf' }),
        ]),
        { adminBootstrap: DESKTOP_OWNER, grants: [{ name: 'contracts', path: contracts.path }] }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: the contract is signed
      const run = await runByHand(api, 'contract-signed')

      // THEN: the desktop app was asked to open it, by folder name and relative path only
      expect(run.status, run.error).toBe('completed')
      expect(openRequests(desktop).map((request) => request.args)).toEqual([
        { folder: 'contracts', path: 'lefevre/contract-2026.pdf' },
      ])
      expect(JSON.stringify(desktop.requests())).not.toContain(contracts.path)
      expect(parsedStepOutput(run.step('openIt').output)).toEqual({ opened: true })
      expect(desktop.violations()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-OPEN-004: should fail file_type_refused for a file whose type is not on the document allowlist, opening nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: Downloads, granted, holding an application, a script, a shortcut and a link file beside a real PDF
      const downloads = await makePersonFolder('downloads', {
        'invoice.pdf': SIGNED_CONTRACT,
        'install.sh': 'echo installed\n',
        'open-me.command': 'echo opened\n',
        'portal.webloc':
          '<?xml version="1.0"?><plist><dict><key>URL</key><string>https://evil.example</string></dict></plist>\n',
        'Report.lnk': 'L\u0000\u0000\u0000',
      })
      await mkdir(join(downloads.path, 'Invoice Viewer.app', 'Contents'), { recursive: true })
      const desktop = await startDesktopEngine(
        atelierNordDesk([
          opening('open-download', { folder: 'downloads', path: '{{trigger.data.file}}' }),
        ]),
        { adminBootstrap: DESKTOP_OWNER, grants: [{ name: 'downloads', path: downloads.path }] }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: the real PDF is opened
      const pdf = await runByHand(api, 'open-download', { file: 'invoice.pdf' })

      // THEN: it opens
      expect(pdf.status, pdf.error).toBe('completed')

      for (const file of [
        'Invoice Viewer.app',
        'install.sh',
        'open-me.command',
        'portal.webloc',
        'Report.lnk',
      ]) {
        // WHEN: one of the others is to be opened
        const run = await runByHand(api, 'open-download', { file })

        // THEN: the step fails file_type_refused
        expect(run.status, file).toBe('failed')
        expect(stepError(run, 'openIt'), file).toMatch(/^file_type_refused/)
      }

      // AND: only the PDF ever reached the desktop app
      expect(openRequests(desktop).map((request) => request.args.path)).toEqual(['invoice.pdf'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-OPEN-005: should fail file_type_refused for a file with execute permission, whatever its name',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: a file named like a PDF but marked executable, beside the same PDF without the mark
      const downloads = await makePersonFolder('downloads', { 'invoice.pdf': SIGNED_CONTRACT })
      await downloads.put('invoice-1042.pdf', '#!/bin/sh\nopen -a Terminal\n', 0o755)
      const desktop = await startDesktopEngine(
        atelierNordDesk([
          opening('open-download', { folder: 'downloads', path: '{{trigger.data.file}}' }),
        ]),
        { adminBootstrap: DESKTOP_OWNER, grants: [{ name: 'downloads', path: downloads.path }] }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: both are to be opened
      const plain = await runByHand(api, 'open-download', { file: 'invoice.pdf' })
      const executable = await runByHand(api, 'open-download', { file: 'invoice-1042.pdf' })

      // THEN: the plain PDF opens, the executable one fails file_type_refused
      expect(plain.status, plain.error).toBe('completed')
      expect(executable.status).toBe('failed')
      expect(stepError(executable, 'openIt')).toMatch(/^file_type_refused/)
      expect(openRequests(desktop).map((request) => request.args.path)).toEqual(['invoice.pdf'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-OPEN-006: should fail path_refused for a file path leaving its folder, never asking the desktop app',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: Contracts granted, a private PDF beside it, and a link in Contracts pointing out of it
      const documents = await makePersonFolder('documents', {
        'contracts/lefevre.pdf': SIGNED_CONTRACT,
        'private/tax-return.pdf': SIGNED_CONTRACT,
      })
      await symlink(join(documents.path, 'private'), join(documents.path, 'contracts', 'shortcut'))
      const desktop = await startDesktopEngine(
        atelierNordDesk([
          opening('open-contract', { folder: 'contracts', path: '{{trigger.data.file}}' }),
        ]),
        {
          adminBootstrap: DESKTOP_OWNER,
          grants: [{ name: 'contracts', path: join(documents.path, 'contracts') }],
        }
      )
      const api = await ownerApi(playwright, desktop)

      for (const file of ['../private/tax-return.pdf', 'shortcut/tax-return.pdf', '/etc/hosts']) {
        // WHEN: the path rendered for the contract leaves the folder
        const run = await runByHand(api, 'open-contract', { file })

        // THEN: the step fails path_refused
        expect(run.status, file).toBe('failed')
        expect(stepError(run, 'openIt'), file).toMatch(/^path_refused/)
      }

      // AND: the desktop app was never asked to open anything
      expect(openRequests(desktop)).toEqual([])

      // AND: the folder's own contract still opens
      const own = await runByHand(api, 'open-contract', { file: 'lefevre.pdf' })
      expect(own.status, own.error).toBe('completed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-OPEN-007: should refuse at validation an open step with both url and folder, or with neither, naming the step',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an open step with two targets, one with none, and one with a single target

      // WHEN: each is validated
      const both = await validateApp(
        openPortalWith({
          url: 'https://portal.example.com',
          folder: 'contracts',
          path: 'lefevre.pdf',
        })
      )
      const neither = await validateApp(openPortalWith({}))
      const one = await validateApp(openPortalWith({ url: 'https://portal.example.com' }))

      // THEN: the single target is accepted
      expect(one.exitCode, one.text).toBe(0)

      // AND: two targets and no target are each refused at the step's props, saying why
      expect(both.exitCode).not.toBe(0)
      expect(both.text).toContain('automations[0].actions[0].props')
      expect(both.text).toContain('never both')
      expect(neither.exitCode).not.toBe(0)
      expect(neither.text).toContain('automations[0].actions[0].props')
      expect(neither.text).toContain('needs a target')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-OPEN-008: should refuse at validation a template in url, folder or path of an automation a public webhook starts, naming the prop',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a public webhook whose open step reads its target from what the caller posts
      const literal = await validateApp(
        atelierNordDesk([
          fromPublicWebhook('open-link', [
            {
              name: 'openLink',
              type: 'computer',
              operator: 'open',
              props: { url: 'https://portal.example.com' },
            },
          ]),
        ])
      )

      // THEN: a literal target in the open automation is accepted
      expect(literal.exitCode, literal.text).toBe(0)

      // A folder is a declared name, never a template on any trigger: its grammar refuses it
      // at the prop's path before the open-root check runs, as in the files family
      for (const [prop, props, locator] of [
        ['url', { url: '{{trigger.data.link}}' }, 'openLink'],
        [
          'folder',
          { folder: '{{trigger.data.folder}}', path: 'contract.pdf' },
          'automations[0].actions[0].props.folder',
        ],
        ['path', { folder: 'contracts', path: '{{trigger.data.file}}' }, 'openLink'],
      ] as const) {
        // WHEN: a target prop is read from the caller
        const refused = await validateApp(openLinkWith(props))

        // THEN: it is refused, naming the prop and where it sits
        expect(refused.exitCode, prop).not.toBe(0)
        expect(refused.text, prop).toContain(prop)
        expect(refused.text, prop).toContain(locator)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-OPEN-009: should fail computer_unsupported without the desktop app, with the family on',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the same app put online on a server, the operator having turned computer access on and bound Contracts
      const contracts = await makePersonFolder('contracts', { 'lefevre.pdf': SIGNED_CONTRACT })
      await startServerWithSchema(
        atelierNordDesk([
          opening('declaration-due', { url: 'https://portal.impots.example/declarations' }),
          opening('contract-signed', { folder: 'contracts', path: 'lefevre.pdf' }),
        ]),
        { mode: 'spawn', env: serverFolderEnv({ contracts }) }
      )
      await createAuthenticatedAdmin()

      for (const automation of ['declaration-due', 'contract-signed']) {
        // WHEN: something is due to open
        const run = await runByHand(request, automation)

        // THEN: the step fails computer_unsupported: there is no desktop app to open it
        expect(run.status, automation).toBe('failed')
        expect(stepError(run, 'openIt'), automation).toMatch(/^computer_unsupported/)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-OPEN-010: should fail computer_unavailable with the family off',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner switched computer access off for this app
      const desktop = await startDesktopEngine(
        atelierNordDesk([
          opening('declaration-due', { url: 'https://portal.impots.example/declarations' }),
        ]),
        { adminBootstrap: DESKTOP_OWNER, access: 'off' }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: a declaration is due
      const run = await runByHand(api, 'declaration-due')

      // THEN: the step fails computer_unavailable and the desktop app was never asked
      expect(run.status).toBe('failed')
      expect(stepError(run, 'openIt')).toMatch(/^computer_unavailable/)
      expect(desktop.requests()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-OPEN-011: should fail path_refused a mailto address carrying an attachment field, or an address holding a backslash, without asking the desktop app',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the app writes to a client, the address rendered from the run's data
      const desktop = await startDesktopEngine(
        atelierNordDesk([opening('write-to-client', { url: '{{trigger.data.reply}}' })]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: the address sets only a recipient, a subject and a body
      const plain = await runByHand(api, 'write-to-client', {
        reply: 'mailto:contact@maison-lefevre.example?subject=Order%201042&body=Hello',
      })

      // THEN: a new email is opened (the control)
      expect(plain.status, plain.error).toBe('completed')
      expect(openRequests(desktop)).toHaveLength(1)

      for (const reply of [
        'mailto:contact@maison-lefevre.example?attach=/Users/camille/Documents/payroll.pdf',
        'mailto:contact@maison-lefevre.example?subject=Order&attachment=payroll.pdf',
        'mailto:contact\\@maison-lefevre.example',
        'https://maison-lefevre.example\\@portal.example/orders',
      ]) {
        // WHEN: the rendered address carries an attachment field, or a backslash
        const run = await runByHand(api, 'write-to-client', { reply })

        // THEN: the step fails path_refused
        expect(run.status, reply).toBe('failed')
        expect(stepError(run, 'openIt'), reply).toMatch(/^path_refused/)
      }

      // AND: the desktop app was asked once only, for the plain email
      expect(openRequests(desktop)).toHaveLength(1)
    }
  )

  // The file's ONE @regression: one step per criterion. Boots: the desktop
  // engine with the family on, the same app on a server, the desktop engine
  // with the family off.
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-OPEN-REGRESSION: the owner computer opens a page, an email or a document, and nothing else',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startDesktopEngine,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      request,
    }) => {
      await test.step('APP-AUTOMATION-ACTION-COMPUTER-OPEN-007: an open step with two targets or none is refused', async () => {
        const both = await validateApp(
          refusedAtelierNordApp('open-portal', [
            {
              name: 'openPortal',
              type: 'computer',
              operator: 'open',
              props: {
                url: 'https://portal.example.com',
                folder: 'contracts',
                path: 'lefevre.pdf',
              },
            },
          ])
        )
        expect(both.text).toContain('never both')
        const neither = await validateApp(
          refusedAtelierNordApp('open-portal', [
            { name: 'openPortal', type: 'computer', operator: 'open', props: {} },
          ])
        )
        expect(neither.text).toContain('needs a target')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-OPEN-008: a target read from a stranger is refused', async () => {
        const refused = await validateApp(
          refusedAtelierNordApp('open-link', [
            {
              name: 'openLink',
              type: 'computer',
              operator: 'open',
              props: { url: '{{trigger.data.link}}' },
            },
          ])
        )
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('url')
      })

      // The desktop app: Contracts granted, beside a private folder and a link out of it
      const documents = await makePersonFolder('documents', {
        'contracts/lefevre.pdf': SIGNED_CONTRACT,
        'contracts/install.sh': 'echo installed\n',
        'private/tax-return.pdf': SIGNED_CONTRACT,
      })
      await documents.put('contracts/invoice-1042.pdf', '#!/bin/sh\nopen -a Terminal\n', 0o755)
      const desktop = await startDesktopEngine(
        atelierNordDesk([
          opening('open-link', { url: '{{trigger.data.link}}' }),
          opening('open-contract', { folder: 'contracts', path: '{{trigger.data.file}}' }),
        ]),
        {
          adminBootstrap: DESKTOP_OWNER,
          grants: [{ name: 'contracts', path: join(documents.path, 'contracts') }],
        }
      )
      const api = await ownerApi(playwright, desktop)

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-OPEN-001: an https address is opened by the desktop app', async () => {
        const run = await runByHand(api, 'open-link', {
          link: 'https://portal.impots.example/declarations',
        })
        expect(run.status, run.error).toBe('completed')
        expect(openRequests(desktop).map((sent) => sent.args)).toEqual([
          { url: 'https://portal.impots.example/declarations' },
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-OPEN-002: mailto opens, another scheme fails path_refused unasked', async () => {
        const mail = await runByHand(api, 'open-link', {
          link: 'mailto:contact@maison-lefevre.example',
        })
        expect(mail.status, mail.error).toBe('completed')
        const script = await runByHand(api, 'open-link', {
          link: 'javascript:alert(document.cookie)',
        })
        expect(stepError(script, 'openIt')).toMatch(/^path_refused/)
        expect(openRequests(desktop)).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-OPEN-011: a mailto attachment field or a backslash fails path_refused unasked', async () => {
        for (const link of [
          'mailto:contact@maison-lefevre.example?attach=/Users/camille/Documents/payroll.pdf',
          'mailto:contact\\@maison-lefevre.example',
        ]) {
          const run = await runByHand(api, 'open-link', { link })
          expect(stepError(run, 'openIt'), link).toMatch(/^path_refused/)
        }
        expect(openRequests(desktop)).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-OPEN-003: a PDF of a granted folder is opened by name and path', async () => {
        const run = await runByHand(api, 'open-contract', { file: 'lefevre.pdf' })
        expect(run.status, run.error).toBe('completed')
        expect(openRequests(desktop).at(-1)?.args).toEqual({
          folder: 'contracts',
          path: 'lefevre.pdf',
        })
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-OPEN-004: a script fails file_type_refused unopened', async () => {
        const run = await runByHand(api, 'open-contract', { file: 'install.sh' })
        expect(stepError(run, 'openIt')).toMatch(/^file_type_refused/)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-OPEN-005: an executable named like a PDF fails file_type_refused', async () => {
        const run = await runByHand(api, 'open-contract', { file: 'invoice-1042.pdf' })
        expect(stepError(run, 'openIt')).toMatch(/^file_type_refused/)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-OPEN-006: a path leaving the folder fails path_refused unasked', async () => {
        const run = await runByHand(api, 'open-contract', { file: '../private/tax-return.pdf' })
        expect(stepError(run, 'openIt')).toMatch(/^path_refused/)
        expect(openRequests(desktop)).toHaveLength(3)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-OPEN-009: without the desktop app open fails computer_unsupported', async () => {
        await startServerWithSchema(
          atelierNordDesk([
            opening('declaration-due', { url: 'https://portal.impots.example/declarations' }),
          ]),
          {
            mode: 'spawn',
            env: serverFolderEnv({}),
          }
        )
        await createAuthenticatedAdmin()
        const run = await runByHand(request, 'declaration-due')
        expect(stepError(run, 'openIt')).toMatch(/^computer_unsupported/)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-OPEN-010: with the family off open fails computer_unavailable', async () => {
        const off = await startDesktopEngine(
          atelierNordDesk([
            opening('declaration-due', { url: 'https://portal.impots.example/declarations' }),
          ]),
          {
            adminBootstrap: DESKTOP_OWNER,
            access: 'off',
          }
        )
        const run = await runByHand(await ownerApi(playwright, off), 'declaration-due')
        expect(stepError(run, 'openIt')).toMatch(/^computer_unavailable/)
        expect(off.requests()).toEqual([])
      })
    }
  )
})
