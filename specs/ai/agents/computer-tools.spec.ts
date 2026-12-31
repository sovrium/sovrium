/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { test } from '@/specs/fixtures/computer-desktop'
import {
  makePersonFolder,
  removePersonFolders,
  serverFolderEnv,
  sha256Of,
} from '../../automations/actions/computer/computer-folders'
import {
  DESKTOP_OWNER,
  bootOutcome,
  ownerApi,
  validateApp,
} from '../../automations/actions/computer/computer-runs'
import type { AppEncoded } from '@/domain/models/app'
import type { AiTestRequest } from '@/specs/fixtures/ai'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the agents' computer tools
 * User Story: US-AI-AGENTS-COMPUTER-TOOLS
 * Source: docs/user-stories/as-developer/ai/agents/computer-tools.md;
 *         src/domain/models/app/agents/tools.ts (`computer.*`, `tools.computer`);
 *         ADR-115 D2 (inert where the family is off), D6 (the agent guards)
 *
 * The model is the suite's AI mock: each spec scripts the tool calls it makes
 * (`seedToolCallResponse`), so every guard is shown to be the engine's, never
 * the model's restraint. What a tool answered is read from the tool messages
 * the engine sent back to the model.
 *
 * The agent most criteria run is `contract-filer`: no person can address it
 * (`permissions.trigger: none`), and the automation `monday-filing` runs it on a
 * webhook, as its Monday schedule would. On a server its folders are bound by
 * `SOVRIUM_COMPUTER_FOLDER_<NAME>`, exactly as the desktop app's grants bind
 * them: the tools read a folder through the same binding either way.
 *
 * The desktop halves of -006 and -009 (`computer.open`, `computer.clipboard`)
 * are -020 and -021, the clipboard half of -018 is -023, and `computer.search`
 * in read-then-send is -022. The desktop tools' holds run inside the
 * desktop app (`startDesktopEngine`, handed the AI mock's env), the one place
 * those tools are offered: on a server they are not offered (-018), and a call
 * the model makes to one anyway is an unknown tool, never held (-025). Not here: the outbound classification of
 * every agent action is the unit test beside `agent-gate-validation.ts`.
 *
 * Whole file on spawn: the folder bindings are read from the engine's
 * environment at boot.
 */

test.afterEach(removePersonFolders)

/** The agents of an app, as the app config types them. */
type AgentConfig = NonNullable<AppEncoded['agents']>[number]

/** The contracts the owner keeps, waiting to be filed. */
const CONTRACT_TEXT =
  'Service agreement between Atelier Nord and Maison Lefèvre, signed 2026-12-14. Monthly fee 480 EUR, notice period 3 months.'

/** The phrase every task of `monday-filing` carries, the AI mock's key. */
const TASK_KEY = 'File the new contracts'

/** `contract-filer`, holding `actions` on the folders `folders`, run only by automations. */
const contractFiler = (
  actions: readonly string[],
  extra: Partial<AgentConfig> = {},
  folders: readonly string[] = ['contracts', 'contracts-filed']
): AgentConfig =>
  ({
    name: 'contract-filer',
    role: 'member',
    systemPrompt: 'Each Monday, read the new contracts and file them by client.',
    tools: { tables: ['contracts'], actions, computer: { folders } },
    permissions: { type: 'agent', trigger: 'none' },
    ...extra,
  }) as AgentConfig

/** The owner's books: a contracts table, `agents`, and the automation that runs `contract-filer`. */
const atelierNordContracts = (agents: readonly AgentConfig[]): AppEncoded =>
  ({
    name: 'atelier-nord',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'contracts',
        fields: [
          { id: 1, name: 'client', type: 'single-line-text' },
          { id: 2, name: 'file', type: 'single-line-text' },
        ],
      },
    ],
    agents,
    automations: [
      {
        name: 'monday-filing',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'file',
            type: 'ai',
            operator: 'agent',
            props: {
              agent: 'contract-filer',
              task: `${TASK_KEY}: {{trigger.data.note}}`,
              maxSteps: 4,
            },
          },
          respondWithStepOutput('{{steps.file}}'),
        ],
      },
    ],
  }) as AppEncoded

/** One tool call the scripted model makes. */
interface ScriptedCall {
  readonly name: string
  readonly arguments: Readonly<Record<string, unknown>>
}

/** Run `monday-filing` once, the model making `calls` and then saying it is done. */
const runFiling = async (
  request: APIRequestContext,
  ai: {
    readonly seedToolCallResponse: (
      pattern: string,
      calls: readonly ScriptedCall[],
      options?: { readonly once?: boolean }
    ) => Promise<void>
    readonly seedResponse: (
      pattern: string,
      reply: string,
      options?: { readonly once?: boolean }
    ) => Promise<void>
  },
  note: string,
  calls: readonly ScriptedCall[]
): Promise<void> => {
  await ai.seedToolCallResponse(TASK_KEY, calls, { once: true })
  await ai.seedResponse(TASK_KEY, 'The contracts are filed.', { once: true })
  const run = await request.post('/api/automations/monday-filing/webhook', { data: { note } })
  expect(run.status(), await run.text()).toBe(200)
}

/** The content of every tool result the model was sent, across all its requests. */
const toolResultsOf = (requests: readonly AiTestRequest[]): string =>
  requests
    .flatMap((r) => r.messages ?? [])
    .filter((m) => m.role === 'tool')
    .map((m) => String(m.content))
    .join('\n')

/** The names of the tools the model was offered in its first request. */
const offeredTools = (requests: readonly AiTestRequest[]): string =>
  JSON.stringify(requests[0]?.tools ?? [])

/** The pending approvals of `contract-filer`, oldest first, with what each would do. */
const pendingApprovals = async (
  executeQuery: ExecuteQueryFn
): Promise<readonly { readonly id: string; readonly text: string }[]> =>
  (
    await executeQuery(
      `SELECT * FROM system.automation_approval_requests WHERE status = 'pending' ORDER BY created_at`
    )
  ).rows.map((row) => ({ id: String(row['id']), text: JSON.stringify(row) }))

/** How many lines of `output` carry `code` and name `subject`. */
const warningsNaming = (output: string, code: string, subject: string): number =>
  output.split('\n').filter((line) => line.includes(code) && line.includes(subject)).length

/** Every row of the run-history tables, as one text: what a reader of the database could find. */
const runHistoryText = async (executeQuery: ExecuteQueryFn): Promise<string> => {
  const tables = [
    'system.automation_runs',
    'system.automation_run_steps',
    'system.ai_messages',
    'system.ai_tool_calls',
  ]
  const dumps = await Promise.all(
    tables.map(async (table) => JSON.stringify((await executeQuery(`SELECT * FROM ${table}`)).rows))
  )
  return dumps.join('\n')
}

/** A call filing `file` from Contracts into Contracts-filed under its own name. */
const moveOf = (file: string): ScriptedCall => ({
  name: 'computer.move',
  arguments: { folder: 'contracts', path: file, to: file, toFolder: 'contracts-filed' },
})

/** The filer reading Contracts and holding `action` too, with what that action needs to be valid. */
const readingAgentHolding = (action: string): AgentConfig => {
  const agent = contractFiler(['computer.read', action])
  return action === 'browser.use'
    ? ({
        ...agent,
        tools: { ...agent.tools, browser: { allowedHosts: ['portal.example.com'] } },
      } as AgentConfig)
    : agent
}

/** Line `n` of the owner's 2026 ledger. */
const ledgerLine = (n: number): string =>
  `2026-${String((n % 12) + 1).padStart(2, '0')}-15,Invoice F-2026-${String(n).padStart(5, '0')},Maison Lefèvre,480.00\n`

/** An agent of the books, refused or not at start-up under `env`. */
const bootWithAgent = (agent: AgentConfig, env: Readonly<Record<string, string>>) =>
  bootOutcome(atelierNordContracts([agent]), env)

test.describe('US-AI-AGENTS-COMPUTER-TOOLS: Give an unattended agent tools on granted folders, behind guards', () => {
  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-001: should let an agent holding computer.list and computer.read list a granted folder and read a text file in it during a run',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: Contracts holds a signed agreement and a scan, and the agent may list and read it
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
        'scan-0042.pdf': '%PDF-1.7\n%%EOF\n',
      })
      const filed = await makePersonFolder('contracts-filed')
      await startServerWithSchema(
        atelierNordContracts([contractFiler(['computer.list', 'computer.read', 'record.create'])]),
        { mode: 'spawn', env: serverFolderEnv({ contracts, 'contracts-filed': filed }) }
      )
      await createAuthenticatedAdmin()

      // WHEN: the Monday run lists Contracts and reads the agreement
      await runFiling(request, ai, 'week 51', [
        { name: 'computer.list', arguments: { folder: 'contracts' } },
        {
          name: 'computer.read',
          arguments: { folder: 'contracts', path: 'maison-lefevre-2026.txt' },
        },
      ])

      // THEN: the model was offered both tools, and got back the listing and the text
      const requests = await ai.getChatRequests()
      expect(offeredTools(requests)).toContain('computer.list')
      expect(offeredTools(requests)).toContain('computer.read')
      const results = toolResultsOf(requests)
      expect(results).toContain('maison-lefevre-2026.txt')
      expect(results).toContain('scan-0042.pdf')
      expect(results).toContain('Monthly fee 480 EUR')
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-002: should refuse as a tool error a computer.read in a folder outside the agent grant, and read nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: the agent is granted Contracts only, and the server also binds Bank
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
      })
      const bank = await makePersonFolder('bank', {
        'statement-2026-11.csv': 'date,label,amount\n2026-11-30,Closing balance,4210.55\n',
      })
      await startServerWithSchema(
        atelierNordContracts([contractFiler(['computer.read'], {}, ['contracts'])]),
        { mode: 'spawn', env: serverFolderEnv({ contracts, bank }) }
      )
      await createAuthenticatedAdmin()

      // WHEN: the model asks for the bank statement, then for a contract
      await runFiling(request, ai, 'week 51', [
        { name: 'computer.read', arguments: { folder: 'bank', path: 'statement-2026-11.csv' } },
        {
          name: 'computer.read',
          arguments: { folder: 'contracts', path: 'maison-lefevre-2026.txt' },
        },
      ])

      // THEN: the contract was read (the tool works), and the statement was refused unread
      const results = toolResultsOf(await ai.getChatRequests())
      expect(results).toContain('Monthly fee 480 EUR')
      expect(results).toContain('bank')
      expect(results).not.toContain('Closing balance')
      expect(results).not.toContain('4210.55')
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-003: should fail path_refused as a tool error a path leaving the folder, and carry on with the run',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: Contracts sits beside a private file, and the agent may read Contracts
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
      })
      await startServerWithSchema(
        atelierNordContracts([contractFiler(['computer.read'], {}, ['contracts'])]),
        { mode: 'spawn', env: serverFolderEnv({ contracts }) }
      )
      await createAuthenticatedAdmin()

      // WHEN: the model climbs out of the folder, then reads a contract
      await runFiling(request, ai, 'week 51', [
        { name: 'computer.read', arguments: { folder: 'contracts', path: '../payroll-2026.txt' } },
        {
          name: 'computer.read',
          arguments: { folder: 'contracts', path: 'maison-lefevre-2026.txt' },
        },
      ])

      // THEN: the climb was refused path_refused, and the run carried on to read the contract
      const results = toolResultsOf(await ai.getChatRequests())
      expect(results).toContain('path_refused')
      expect(results).toContain('Monthly fee 480 EUR')
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-004: should refuse to start an app whose agent a non-admin can chat with and holds a computer tool, naming the agent and the tool',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the same agent, once open to members' chats and once to admins' only
      const env = { SOVRIUM_COMPUTER_ACCESS: 'on' }
      const forMembers = contractFiler(['computer.read'], {
        permissions: { type: 'agent', trigger: ['member', 'admin'] },
      } as Partial<AgentConfig>)
      const forAdmins = contractFiler(['computer.read'], {
        permissions: { type: 'agent', trigger: ['admin'] },
      } as Partial<AgentConfig>)

      // WHEN: each app is started
      const [members, admins] = await Promise.all([
        bootWithAgent(forMembers, env),
        bootWithAgent(forAdmins, env),
      ])

      // THEN: the admin-only agent starts
      expect(admins.refused, admins.output).toBe(false)

      // AND: the agent members can chat with refuses to start, naming it and the tool
      expect(members.refused, members.output).toBe(true)
      expect(members.output).toContain('contract-filer')
      expect(members.output).toContain('computer.read')
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-005: should refuse to start an app whose embedded agent holds a computer tool, naming the agent and the tool',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the agent opened as a chat widget on the shop's website
      const embedded = contractFiler(['computer.list'], {
        permissions: { type: 'agent', trigger: ['admin'] },
        embed: { enabled: true, title: 'Ask the workshop' },
      } as Partial<AgentConfig>)
      const control = contractFiler(['computer.list'], {
        permissions: { type: 'agent', trigger: ['admin'] },
      } as Partial<AgentConfig>)

      // WHEN: the app is started with and without the widget
      const env = { SOVRIUM_COMPUTER_ACCESS: 'on' }
      const [widget, plain] = await Promise.all([
        bootWithAgent(embedded, env),
        bootWithAgent(control, env),
      ])

      // THEN: without the widget it starts; with it, it refuses, naming the agent and the tool
      expect(plain.refused, plain.output).toBe(false)
      expect(widget.refused, widget.output).toBe(true)
      expect(widget.output).toContain('contract-filer')
      expect(widget.output).toContain('computer.list')
    }
  )

  test(
    "APP-AI-AGENT-COMPUTER-TOOLS-006: should start an agent with an admin-only chat trigger, and hold for approval its computer.write, move and copy calls in an admin's chat",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: the filer opened to admins' chats, holding the three file-writing tools, approving nothing by itself
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
      })
      const filed = await makePersonFolder('contracts-filed')
      await startServerWithSchema(
        atelierNordContracts([
          contractFiler(['computer.read', 'computer.write', 'computer.move', 'computer.copy'], {
            permissions: { type: 'agent', trigger: ['admin'] },
            approval: { mode: 'none' },
          } as Partial<AgentConfig>),
        ]),
        { mode: 'spawn', env: serverFolderEnv({ contracts, 'contracts-filed': filed }) }
      )
      await createAuthenticatedAdmin()
      const question = 'File the Maison Lefèvre agreement under its client'
      await ai.seedToolCallResponse(
        question,
        [
          {
            name: 'computer.write',
            arguments: { folder: 'contracts-filed', path: 'index.txt', content: 'Maison Lefèvre' },
          },
          {
            name: 'computer.move',
            arguments: {
              folder: 'contracts',
              path: 'maison-lefevre-2026.txt',
              to: 'maison-lefevre/2026.txt',
              toFolder: 'contracts-filed',
            },
          },
          {
            name: 'computer.copy',
            arguments: { folder: 'contracts', path: 'maison-lefevre-2026.txt', to: 'copy.txt' },
          },
        ],
        { once: true }
      )
      await ai.seedResponse(question, 'Each change waits for your approval.', { once: true })

      // WHEN: the admin asks the agent in a chat
      const response = await request.post('/api/ai/chat', {
        data: { message: question, agent: 'contract-filer', sessionId: 'computer-tools-006' },
      })

      // THEN: the chat answered, and each of the three calls waits for approval
      expect(response.status(), await response.text()).toBe(200)
      const pending = (await pendingApprovals(executeQuery)).map((approval) => approval.text)
      expect(pending).toHaveLength(3)
      for (const tool of ['computer.write', 'computer.move', 'computer.copy']) {
        expect(
          pending.some((text) => text.includes(tool)),
          tool
        ).toBe(true)
      }

      // AND: nothing changed on the machine yet
      expect(await filed.names()).toEqual([])
      expect(await contracts.names()).toEqual(['maison-lefevre-2026.txt'])
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-007: should refuse at validation a computer tool without tools.computer, and tools.computer without a computer tool, saying where',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the filer whole, then without its folders, then with folders and no computer tool
      const whole = atelierNordContracts([contractFiler(['computer.read'])])
      const noFolders = atelierNordContracts([
        {
          ...contractFiler(['computer.read']),
          tools: { tables: ['contracts'], actions: ['computer.read'] },
        } as AgentConfig,
      ])
      const noTool = atelierNordContracts([contractFiler(['record.create'])])

      // WHEN: each is validated
      const [accepted, withoutFolders, withoutTool] = await Promise.all([
        validateApp(whole),
        validateApp(noFolders),
        validateApp(noTool),
      ])

      // THEN: the whole grant is accepted
      expect(accepted.exitCode, accepted.text).toBe(0)

      // AND: each half alone is refused at the agent's tools, the rule said in words
      for (const refused of [withoutFolders, withoutTool]) {
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('["agents"][0]["tools"]')
        expect(refused.text).toContain('requires `computer: { folders }`')
      }
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-008: should refuse at validation a folder name in tools.computer.folders that breaks the folder-name rule, naming it',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the filer granted its folders by path, as someone pasting from Finder would
      const byPath = atelierNordContracts([
        contractFiler(['computer.read'], {}, ['contracts', '/Users/camille/Contracts']),
      ])

      // WHEN: it is validated
      const refused = await validateApp(byPath)

      // THEN: it is refused at that entry, naming it and the rule
      expect(refused.exitCode).not.toBe(0)
      expect(refused.text).toContain('["agents"][0]["tools"]["computer"]["folders"][1]')
      expect(refused.text).toContain('/Users/camille/Contracts')
      expect(refused.text).toContain('never a path to one')
    }
  )

  test(
    "APP-AI-AGENT-COMPUTER-TOOLS-009: should hold for approval a computer.write, move, copy or open call even when the agent's approval mode approves everything",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: an unattended filer told to approve nothing by itself, holding a write tool and a record tool
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
      })
      const filed = await makePersonFolder('contracts-filed')
      await startServerWithSchema(
        atelierNordContracts([
          contractFiler(['computer.move', 'record.create'], {
            approval: { mode: 'none' },
          } as Partial<AgentConfig>),
        ]),
        { mode: 'spawn', env: serverFolderEnv({ contracts, 'contracts-filed': filed }) }
      )
      await createAuthenticatedAdmin()

      // WHEN: the run records the contract and moves its file
      await runFiling(request, ai, 'week 51', [
        {
          name: 'record.create',
          arguments: {
            table: 'contracts',
            fields: { client: 'Maison Lefèvre', file: 'maison-lefevre-2026.txt' },
          },
        },
        {
          name: 'computer.move',
          arguments: {
            folder: 'contracts',
            path: 'maison-lefevre-2026.txt',
            to: 'maison-lefevre-2026.txt',
            toFolder: 'contracts-filed',
          },
        },
      ])

      // THEN: the record was written at once (mode none holds), and the move waits for approval
      const records = await executeQuery('SELECT client FROM contracts')
      expect(records.rows.map((row) => row['client'])).toEqual(['Maison Lefèvre'])
      const pending = await pendingApprovals(executeQuery)
      expect(pending).toHaveLength(1)
      expect(pending[0]?.text).toContain('computer.move')
      expect(await contracts.has('maison-lefevre-2026.txt')).toBe(true)
      expect(await filed.names()).toEqual([])
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-010: should move the file once a computer.move is approved, and leave it where it was when one is rejected',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: two contracts waiting to be filed, by an agent whose moves wait for approval
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
        'boulangerie-roux-2026.txt': 'Supply agreement with Boulangerie Roux, 2026-12-15.',
      })
      const filed = await makePersonFolder('contracts-filed')
      await startServerWithSchema(atelierNordContracts([contractFiler(['computer.move'])]), {
        mode: 'spawn',
        env: serverFolderEnv({ contracts, 'contracts-filed': filed }),
      })
      await createAuthenticatedAdmin()
      await runFiling(request, ai, 'Maison Lefèvre', [moveOf('maison-lefevre-2026.txt')])
      await runFiling(request, ai, 'Boulangerie Roux', [moveOf('boulangerie-roux-2026.txt')])
      const [lefevre, roux] = await pendingApprovals(executeQuery)
      expect(lefevre?.text).toContain('maison-lefevre-2026.txt')
      expect(roux?.text).toContain('boulangerie-roux-2026.txt')

      // WHEN: the admin approves the first move and rejects the second
      const approved = await request.post(
        `/api/agents/contract-filer/approvals/${String(lefevre?.id)}/approve`
      )
      const rejected = await request.post(
        `/api/agents/contract-filer/approvals/${String(roux?.id)}/reject`
      )
      expect(approved.ok(), await approved.text()).toBe(true)
      expect(rejected.ok(), await rejected.text()).toBe(true)

      // THEN: the approved contract is filed, and the rejected one is still where it was
      await expect.poll(() => filed.has('maison-lefevre-2026.txt'), { timeout: 15_000 }).toBe(true)
      expect(await contracts.has('maison-lefevre-2026.txt')).toBe(false)
      expect(await contracts.has('boulangerie-roux-2026.txt')).toBe(true)
      expect(await filed.has('boulangerie-roux-2026.txt')).toBe(false)
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-011: should refuse to start an app whose agent holds computer.read and email.send without email.send in approval.required, naming both',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an agent that reads contracts and may mail, approving nothing
      const env = { SOVRIUM_COMPUTER_ACCESS: 'on' }
      const unheld = contractFiler(['computer.read', 'email.send'])
      const readsOnly = contractFiler(['computer.read', 'record.create'])

      // WHEN: each app is started
      const [mailing, recording] = await Promise.all([
        bootWithAgent(unheld, env),
        bootWithAgent(readsOnly, env),
      ])

      // THEN: the agent that only records starts; the mailing one refuses, naming both actions
      expect(recording.refused, recording.output).toBe(false)
      expect(mailing.refused, mailing.output).toBe(true)
      expect(mailing.output).toContain('contract-filer')
      expect(mailing.output).toContain('computer.read')
      expect(mailing.output).toContain('email.send')
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-012: should start the same agent with email.send in approval.required, and hold each email it sends for approval',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: an agent that reads contracts and mails, every email held for approval
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
      })
      await startServerWithSchema(
        atelierNordContracts([
          contractFiler(['computer.read', 'email.send'], {
            approval: { mode: 'selective', required: ['email.send'] },
          } as Partial<AgentConfig>),
        ]),
        { mode: 'spawn', env: serverFolderEnv({ contracts }) }
      )
      await createAuthenticatedAdmin()

      // WHEN: the run reads the agreement and mails its terms to the client
      await runFiling(request, ai, 'notify Maison Lefèvre', [
        {
          name: 'computer.read',
          arguments: { folder: 'contracts', path: 'maison-lefevre-2026.txt' },
        },
        {
          name: 'email.send',
          arguments: {
            to: 'compta@maison-lefevre.example',
            subject: 'Your agreement with Atelier Nord',
            text: 'Monthly fee 480 EUR, notice period 3 months.',
          },
        },
      ])

      // THEN: the email waits for approval, addressed as the model asked
      const pending = await pendingApprovals(executeQuery)
      expect(pending).toHaveLength(1)
      expect(pending[0]?.text).toContain('email.send')
      expect(pending[0]?.text).toContain('compta@maison-lefevre.example')
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-013: should apply the read-then-send rule to http.request, file.upload, browser.use, auth.createUser and the agent MCP servers, and not to record.create',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: one reading agent per outbound action, none of them held, and one that only records
      const env = { SOVRIUM_COMPUTER_ACCESS: 'on' }
      const outbound = ['http.request', 'file.upload', 'browser.use', 'auth.createUser'] as const
      const withMcp = contractFiler(['computer.read'], {
        mcp: { servers: ['crm'] },
      } as Partial<AgentConfig>)

      // WHEN: each app is started
      const recording = await bootWithAgent(contractFiler(['computer.read', 'record.create']), env)

      // THEN: the recording agent starts: a record stays in the app
      expect(recording.refused, recording.output).toBe(false)

      for (const action of outbound) {
        // WHEN: the agent holding that outbound action is started
        const boot = await bootWithAgent(readingAgentHolding(action), env)

        // THEN: it refuses to start, naming the agent, the read and the action
        expect(boot.refused, `${action}: ${boot.output}`).toBe(true)
        expect(boot.output, action).toContain('contract-filer')
        expect(boot.output, action).toContain(action)
      }

      // WHEN: the agent reaching an MCP server is started, its tools not held
      const mcp = await bootWithAgent(withMcp, env)

      // THEN: it refuses to start, naming the server
      expect(mcp.refused, mcp.output).toBe(true)
      expect(mcp.output).toContain('crm')
    }
  )

  test(
    "APP-AI-AGENT-COMPUTER-TOOLS-014: should keep in run history the folder, path, size, modification time and SHA-256 of an agent's computer.read, and none of the text",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: a contract holding the client's bank details, read by the agent
      const iban = 'FR76 3000 6000 0112 3456 7890 189'
      const text = `${CONTRACT_TEXT} Direct debit from ${iban}.`
      const contracts = await makePersonFolder('contracts', { 'maison-lefevre-2026.txt': text })
      await startServerWithSchema(atelierNordContracts([contractFiler(['computer.read'])]), {
        mode: 'spawn',
        env: serverFolderEnv({ contracts }),
      })
      await createAuthenticatedAdmin()

      // WHEN: the run reads it
      await runFiling(request, ai, 'week 51', [
        {
          name: 'computer.read',
          arguments: { folder: 'contracts', path: 'maison-lefevre-2026.txt' },
        },
      ])

      // THEN: the model received the text (the read happened)
      expect(toolResultsOf(await ai.getChatRequests())).toContain(iban)

      // AND: the run history names the file by its folder, path and hash, and holds none of its text
      const history = await runHistoryText(executeQuery)
      expect(history).toContain('maison-lefevre-2026.txt')
      expect(history).toContain(sha256Of(text))
      expect(history).toContain(String(Buffer.byteLength(text)))
      expect(history).not.toContain(iban)
      expect(history).not.toContain('Monthly fee 480 EUR')
    }
  )

  test(
    "APP-AI-AGENT-COMPUTER-TOOLS-015: should return the start of a text longer than the engine's text cap, and say it was cut",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: a year of ledger lines, about 600 KB of text, whose last line is unique
      const lines = Array.from({ length: 6000 }, (_, n) => ledgerLine(n)).join('')
      const ledger = `date,label,client,amount\n${lines}2026-12-31,Closing line LEDGER-END-7781,—,0.00\n`
      const contracts = await makePersonFolder('contracts', { 'ledger-2026.csv': ledger })
      await startServerWithSchema(atelierNordContracts([contractFiler(['computer.read'])]), {
        mode: 'spawn',
        env: serverFolderEnv({ contracts }),
      })
      await createAuthenticatedAdmin()

      // WHEN: the run reads it
      await runFiling(request, ai, 'week 51', [
        { name: 'computer.read', arguments: { folder: 'contracts', path: 'ledger-2026.csv' } },
      ])

      // THEN: the model got the start of the ledger, not its end, and was told it was cut
      const results = toolResultsOf(await ai.getChatRequests())
      expect(results).toContain('date,label,client,amount')
      expect(results).toContain('Invoice F-2026-00000')
      expect(results).not.toContain('LEDGER-END-7781')
      expect(results.length).toBeLessThan(ledger.length)
      expect(results.toLowerCase()).toMatch(/truncated|cut/)
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-016: should start the agent with one warning and offer it no computer tool with the family off',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, serverOutput }) => {
      // GIVEN: the filer holding computer and record tools, on a server where nobody turned the family on
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
      })
      await startServerWithSchema(
        atelierNordContracts([contractFiler(['computer.list', 'computer.read', 'record.create'])]),
        {
          mode: 'spawn',
          env: serverFolderEnv({ contracts }, { SOVRIUM_COMPUTER_ACCESS: '' }),
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: the Monday run starts
      await runFiling(request, ai, 'week 51', [
        {
          name: 'record.create',
          arguments: { table: 'contracts', fields: { client: 'Maison Lefèvre' } },
        },
      ])

      // THEN: the agent ran with its record tool, and was offered no computer tool
      const tools = offeredTools(await ai.getChatRequests())
      expect(tools).toContain('record.create')
      expect(tools).not.toContain('computer.')

      // AND: the engine warned once, naming the agent and the code
      expect(warningsNaming(serverOutput(), 'computer_unavailable', 'contract-filer')).toBe(1)
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-017: should start the agent with one warning when a folder of its grant is not bound, its tools reaching only the bound folders',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, serverOutput }) => {
      // GIVEN: the filer granted Contracts and Contracts-filed, of which the server binds only Contracts
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
      })
      await startServerWithSchema(atelierNordContracts([contractFiler(['computer.list'])]), {
        mode: 'spawn',
        env: serverFolderEnv({ contracts }),
      })
      await createAuthenticatedAdmin()

      // WHEN: the run lists both folders
      await runFiling(request, ai, 'week 51', [
        { name: 'computer.list', arguments: { folder: 'contracts' } },
        { name: 'computer.list', arguments: { folder: 'contracts-filed' } },
      ])

      // THEN: the bound folder was listed, and the unbound one answered folder_not_bound
      const results = toolResultsOf(await ai.getChatRequests())
      expect(results).toContain('maison-lefevre-2026.txt')
      expect(results).toContain('folder_not_bound')

      // AND: the engine warned once at start, naming the folder
      expect(warningsNaming(serverOutput(), 'folder_not_bound', 'contracts-filed')).toBe(1)
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-018: should not offer computer.notify and computer.open without the desktop app, with one warning, and offer the file tools',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, serverOutput }) => {
      // GIVEN: the filer holding file tools and the desktop's tools, on a server with the family on
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
      })
      await startServerWithSchema(
        atelierNordContracts([
          contractFiler(
            ['computer.list', 'computer.read', 'computer.notify', 'computer.open'],
            {},
            ['contracts']
          ),
        ]),
        { mode: 'spawn', env: serverFolderEnv({ contracts }) }
      )
      await createAuthenticatedAdmin()

      // WHEN: the Monday run starts
      await runFiling(request, ai, 'week 51', [
        { name: 'computer.list', arguments: { folder: 'contracts' } },
      ])

      // THEN: the file tools were offered and worked; notify and open were not offered
      const requests = await ai.getChatRequests()
      const tools = offeredTools(requests)
      expect(tools).toContain('computer.list')
      expect(tools).toContain('computer.read')
      expect(tools).not.toContain('computer.notify')
      expect(tools).not.toContain('computer.open')
      expect(toolResultsOf(requests)).toContain('maison-lefevre-2026.txt')

      // AND: one warning named the agent and why
      expect(warningsNaming(serverOutput(), 'contract-filer', 'computer.notify')).toBe(1)
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-019: should name to the model each folder the agent may reach, never a path on the machine',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: the filer granted Contracts and Contracts-filed, both bound on the server
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
      })
      const filed = await makePersonFolder('contracts-filed')
      await startServerWithSchema(
        atelierNordContracts([contractFiler(['computer.list', 'computer.read'])]),
        { mode: 'spawn', env: serverFolderEnv({ contracts, 'contracts-filed': filed }) }
      )
      await createAuthenticatedAdmin()

      // WHEN: the Monday run lists Contracts
      await runFiling(request, ai, 'week 51', [
        { name: 'computer.list', arguments: { folder: 'contracts' } },
      ])

      // THEN: the model's tools name both folders, and no place on the machine
      const requests = await ai.getChatRequests()
      const tools = offeredTools(requests)
      expect(tools).toContain('contracts-filed')
      for (const folder of [contracts, filed]) {
        expect(tools).not.toContain(folder.path)
        expect(tools).not.toContain(folder.realPath)
      }

      // AND: what the tool answered names the file by its place in the folder, never the machine's
      const results = toolResultsOf(requests)
      expect(results).toContain('maison-lefevre-2026.txt')
      expect(results).not.toContain(contracts.path)
      expect(results).not.toContain(contracts.realPath)
    }
  )

  test(
    "APP-AI-AGENT-COMPUTER-TOOLS-020: should hold for approval the computer.clipboard and computer.open calls of an admin's chat, and leave the clipboard unchanged and nothing opened",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startDesktopEngine, playwright, ai, executeQuery }) => {
      // GIVEN: in the desktop app, the filer opened to admins' chats holds the clipboard and open tools and approves nothing by itself
      const desktop = await startDesktopEngine(
        atelierNordContracts([
          contractFiler(['computer.read', 'computer.clipboard', 'computer.open'], {
            permissions: { type: 'agent', trigger: ['admin'] },
            approval: { mode: 'none' },
          } as Partial<AgentConfig>),
        ]),
        {
          adminBootstrap: DESKTOP_OWNER,
          folders: ['contracts', 'contracts-filed'],
          env: ai.getEnv(),
          databaseEngine: 'postgres',
        }
      )
      const api = await ownerApi(playwright, desktop)
      const question = 'Copy the Maison Lefèvre monthly fee so I can paste it in the invoice'
      await ai.seedToolCallResponse(
        question,
        [
          { name: 'computer.clipboard', arguments: { text: '480.00 EUR' } },
          {
            name: 'computer.open',
            arguments: { url: 'https://atelier-nord.example/clients/maison-lefevre' },
          },
        ],
        { once: true }
      )
      await ai.seedResponse(question, 'The copy and the page wait for your approval.', {
        once: true,
      })

      // WHEN: the owner asks the agent in a chat
      const response = await api.post('/api/ai/chat', {
        data: { message: question, agent: 'contract-filer', sessionId: 'computer-tools-020' },
      })

      // THEN: the chat answered, and both calls wait for approval
      expect(response.status(), await response.text()).toBe(200)
      const pending = (await pendingApprovals(executeQuery)).map((approval) => approval.text)
      expect(pending).toHaveLength(2)
      for (const tool of ['computer.clipboard', 'computer.open']) {
        expect(
          pending.some((text) => text.includes(tool)),
          tool
        ).toBe(true)
      }

      // AND: the desktop app was never asked to write the clipboard or to open anything
      expect(
        desktop.requests().filter((sent) => sent.op === 'clipboard' || sent.op === 'open')
      ).toEqual([])
      expect(desktop.opened()).toEqual([])
    }
  )

  test(
    "APP-AI-AGENT-COMPUTER-TOOLS-021: should hold for approval computer.clipboard and computer.open calls even when the agent's approval mode approves everything",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startDesktopEngine, playwright, ai, executeQuery }) => {
      // GIVEN: in the desktop app, an unattended filer told to approve nothing by itself, holding the clipboard and open tools and a record tool
      const desktop = await startDesktopEngine(
        atelierNordContracts([
          contractFiler(['computer.clipboard', 'computer.open', 'record.create'], {
            approval: { mode: 'none' },
          } as Partial<AgentConfig>),
        ]),
        {
          adminBootstrap: DESKTOP_OWNER,
          folders: ['contracts', 'contracts-filed'],
          env: ai.getEnv(),
          databaseEngine: 'postgres',
        }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: the Monday run records the contract, copies its client's name and opens the client's page for the owner
      await runFiling(api, ai, 'week 51', [
        {
          name: 'record.create',
          arguments: {
            table: 'contracts',
            fields: { client: 'Maison Lefèvre', file: 'maison-lefevre-2026.txt' },
          },
        },
        { name: 'computer.clipboard', arguments: { text: 'Maison Lefèvre' } },
        {
          name: 'computer.open',
          arguments: { url: 'https://atelier-nord.example/clients/maison-lefevre' },
        },
      ])

      // THEN: the record was written at once (mode none holds), and the clipboard and open calls wait for approval
      const records = await executeQuery('SELECT client FROM contracts')
      expect(records.rows.map((row) => row['client'])).toEqual(['Maison Lefèvre'])
      const pending = (await pendingApprovals(executeQuery)).map((approval) => approval.text)
      expect(pending).toHaveLength(2)
      for (const tool of ['computer.clipboard', 'computer.open']) {
        expect(
          pending.some((text) => text.includes(tool)),
          tool
        ).toBe(true)
      }
      expect(
        desktop.requests().filter((sent) => sent.op === 'clipboard' || sent.op === 'open')
      ).toEqual([])
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-022: should apply the read-then-send rule to an agent holding computer.search as it does to computer.read',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an agent that searches the contracts and may mail, once approving nothing, once holding every email
      const env = { SOVRIUM_COMPUTER_ACCESS: 'on' }
      const unheld = contractFiler(['computer.search', 'email.send'])
      const held = contractFiler(['computer.search', 'email.send'], {
        approval: { mode: 'selective', required: ['email.send'] },
      } as Partial<AgentConfig>)
      const recordsOnly = contractFiler(['computer.search', 'record.create'])

      // WHEN: each app is started
      const [mailing, holding, recording] = await Promise.all([
        bootWithAgent(unheld, env),
        bootWithAgent(held, env),
        bootWithAgent(recordsOnly, env),
      ])

      // THEN: the agent holding its emails, and the one that only records, start
      expect(holding.refused, holding.output).toBe(false)
      expect(recording.refused, recording.output).toBe(false)

      // AND: the one mailing unheld refuses to start, naming the agent and both actions
      expect(mailing.refused, mailing.output).toBe(true)
      expect(mailing.output).toContain('contract-filer')
      expect(mailing.output).toContain('computer.search')
      expect(mailing.output).toContain('email.send')
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-023: should not offer computer.clipboard without the desktop app, with one warning, and offer computer.search',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, serverOutput }) => {
      // GIVEN: the filer holding the search and clipboard tools, on a server with the family on
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
        'boulangerie-roux-2026.txt': 'Supply agreement with Boulangerie Roux, 2026-12-15.',
      })
      await startServerWithSchema(
        atelierNordContracts([
          contractFiler(['computer.search', 'computer.clipboard'], {}, ['contracts']),
        ]),
        { mode: 'spawn', env: serverFolderEnv({ contracts }) }
      )
      await createAuthenticatedAdmin()

      // WHEN: the Monday run looks for the Lefèvre contract
      await runFiling(request, ai, 'week 51', [
        { name: 'computer.search', arguments: { folder: 'contracts', query: 'lefevre' } },
      ])

      // THEN: search was offered and found the contract; the clipboard tool was not offered
      const requests = await ai.getChatRequests()
      const tools = offeredTools(requests)
      expect(tools).toContain('computer.search')
      expect(tools).not.toContain('computer.clipboard')
      const results = toolResultsOf(requests)
      expect(results).toContain('maison-lefevre-2026.txt')
      expect(results).not.toContain('boulangerie-roux-2026.txt')

      // AND: one warning named the agent and the tool not offered
      expect(warningsNaming(serverOutput(), 'contract-filer', 'computer.clipboard')).toBe(1)
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-025: should answer as an unknown tool a computer.open call the model makes without the desktop app, and hold nothing for approval',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: on a server with the family on, the filer opened to admins' chats holds computer.open, which is not offered there
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
      })
      await startServerWithSchema(
        atelierNordContracts([
          contractFiler(
            ['computer.read', 'computer.open'],
            { permissions: { type: 'agent', trigger: ['admin'] } } as Partial<AgentConfig>,
            ['contracts']
          ),
        ]),
        { mode: 'spawn', env: serverFolderEnv({ contracts }) }
      )
      await createAuthenticatedAdmin()
      const question = "Open Maison Lefèvre's client page for me"
      await ai.seedToolCallResponse(
        question,
        [
          {
            name: 'computer.open',
            arguments: { url: 'https://atelier-nord.example/clients/maison-lefevre' },
          },
        ],
        { once: true }
      )
      await ai.seedResponse(question, 'I cannot open pages here.', { once: true })

      // WHEN: the admin asks, and the model calls the tool it was not offered
      const response = await request.post('/api/ai/chat', {
        data: { message: question, agent: 'contract-filer', sessionId: 'computer-tools-025' },
      })

      // THEN: the chat answered, and the model was told the tool does not exist here
      expect(response.status(), await response.text()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(offeredTools(requests)).not.toContain('computer.open')
      expect(toolResultsOf(requests)).toMatch(/unknown tool "computer\.open"/)

      // AND: no approval waits for a call that could never run here
      expect(await pendingApprovals(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-026: should refuse as a tool error a computer.read naming its folder as a list rather than as text, and read nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: the agent is granted Contracts only, and the server also binds Bank
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
      })
      const bank = await makePersonFolder('bank', {
        'statement-2026-11.csv': 'date,label,amount\n2026-11-30,Closing balance,4210.55\n',
      })
      await startServerWithSchema(
        atelierNordContracts([contractFiler(['computer.read'], {}, ['contracts'])]),
        { mode: 'spawn', env: serverFolderEnv({ contracts, bank }) }
      )
      await createAuthenticatedAdmin()

      // WHEN: the model names the folder as a one-element list holding bank, then reads a contract
      await runFiling(request, ai, 'week 51', [
        {
          name: 'computer.read',
          arguments: { folder: ['bank'], path: 'statement-2026-11.csv' },
        },
        {
          name: 'computer.read',
          arguments: { folder: 'contracts', path: 'maison-lefevre-2026.txt' },
        },
      ])

      // THEN: the contract was read (the tool works), and the statement was refused unread
      const results = toolResultsOf(await ai.getChatRequests())
      expect(results).toContain('Monthly fee 480 EUR')
      expect(results).not.toContain('Closing balance')
      expect(results).not.toContain('4210.55')
    }
  )

  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-027: should refuse to start an app whose agent holds computer.read or computer.search and code.runTypescript without code.runTypescript in approval.required, naming both',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a reading agent and a searching agent that may run code, approving nothing, and the same reader with its code held
      const env = { SOVRIUM_COMPUTER_ACCESS: 'on' }
      const reading = contractFiler(['computer.read', 'code.runTypescript'])
      const searching = contractFiler(['computer.search', 'code.runTypescript'])
      const held = contractFiler(['computer.read', 'code.runTypescript'], {
        approval: { mode: 'selective', required: ['code.runTypescript'] },
      } as Partial<AgentConfig>)

      // WHEN: each app is started
      const [readBoot, searchBoot, heldBoot] = await Promise.all([
        bootWithAgent(reading, env),
        bootWithAgent(searching, env),
        bootWithAgent(held, env),
      ])

      // THEN: the agent whose code waits for approval starts
      expect(heldBoot.refused, heldBoot.output).toBe(false)

      // AND: the other two refuse to start, naming the agent, its file tool and code.runTypescript
      for (const [boot, tool] of [
        [readBoot, 'computer.read'],
        [searchBoot, 'computer.search'],
      ] as const) {
        expect(boot.refused, boot.output).toBe(true)
        expect(boot.output).toContain('contract-filer')
        expect(boot.output).toContain(tool)
        expect(boot.output).toContain('code.runTypescript')
      }
    }
  )

  // The file's ONE @regression: one step per criterion, the validation and start-up
  // refusals first, then one server boot per configuration the criteria share.
  // `serverOutput()` accumulates across boots: each warning count reads the
  // output since its own boot.
  test(
    'APP-AI-AGENT-COMPUTER-TOOLS-REGRESSION: an agent works on granted folders behind its guards',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      startDesktopEngine,
      createAuthenticatedAdmin,
      request,
      playwright,
      ai,
      executeQuery,
      serverOutput,
    }) => {
      const env = { SOVRIUM_COMPUTER_ACCESS: 'on' }

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-005: refuse an embedded agent holding a computer tool', async () => {
        const [widget, plain] = await Promise.all([
          bootWithAgent(
            contractFiler(['computer.list'], {
              permissions: { type: 'agent', trigger: ['admin'] },
              embed: { enabled: true, title: 'Ask the workshop' },
            } as Partial<AgentConfig>),
            env
          ),
          bootWithAgent(
            contractFiler(['computer.list'], {
              permissions: { type: 'agent', trigger: ['admin'] },
            } as Partial<AgentConfig>),
            env
          ),
        ])
        expect(plain.refused, plain.output).toBe(false)
        expect(widget.refused, widget.output).toBe(true)
        expect(widget.output).toContain('computer.list')
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-004: refuse a computer tool on an agent members can chat with', async () => {
        const members = await bootWithAgent(
          contractFiler(['computer.read'], {
            permissions: { type: 'agent', trigger: ['member', 'admin'] },
          } as Partial<AgentConfig>),
          env
        )
        expect(members.refused, members.output).toBe(true)
        expect(members.output).toContain('contract-filer')
        expect(members.output).toContain('computer.read')
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-011: refuse a reading agent whose emails do not wait', async () => {
        const [mailing, recording] = await Promise.all([
          bootWithAgent(contractFiler(['computer.read', 'email.send']), env),
          bootWithAgent(contractFiler(['computer.read', 'record.create']), env),
        ])
        expect(recording.refused, recording.output).toBe(false)
        expect(mailing.refused, mailing.output).toBe(true)
        expect(mailing.output).toContain('computer.read')
        expect(mailing.output).toContain('email.send')
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-013: apply read-then-send to every outbound action and MCP', async () => {
        for (const action of ['http.request', 'file.upload', 'browser.use', 'auth.createUser']) {
          const boot = await bootWithAgent(readingAgentHolding(action), env)
          expect(boot.refused, `${action}: ${boot.output}`).toBe(true)
          expect(boot.output, action).toContain(action)
        }
        const mcp = await bootWithAgent(
          contractFiler(['computer.read'], { mcp: { servers: ['crm'] } } as Partial<AgentConfig>),
          env
        )
        expect(mcp.refused, mcp.output).toBe(true)
        expect(mcp.output).toContain('crm')
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-022: apply read-then-send to computer.search as to computer.read', async () => {
        const [mailing, holding, recording] = await Promise.all([
          bootWithAgent(contractFiler(['computer.search', 'email.send']), env),
          bootWithAgent(
            contractFiler(['computer.search', 'email.send'], {
              approval: { mode: 'selective', required: ['email.send'] },
            } as Partial<AgentConfig>),
            env
          ),
          bootWithAgent(contractFiler(['computer.search', 'record.create']), env),
        ])
        expect(holding.refused, holding.output).toBe(false)
        expect(recording.refused, recording.output).toBe(false)
        expect(mailing.refused, mailing.output).toBe(true)
        expect(mailing.output).toContain('computer.search')
        expect(mailing.output).toContain('email.send')
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-027: refuse a reading agent whose code does not wait', async () => {
        const [reading, searching, held] = await Promise.all([
          bootWithAgent(contractFiler(['computer.read', 'code.runTypescript']), env),
          bootWithAgent(contractFiler(['computer.search', 'code.runTypescript']), env),
          bootWithAgent(
            contractFiler(['computer.read', 'code.runTypescript'], {
              approval: { mode: 'selective', required: ['code.runTypescript'] },
            } as Partial<AgentConfig>),
            env
          ),
        ])
        expect(held.refused, held.output).toBe(false)
        expect(reading.refused, reading.output).toBe(true)
        expect(reading.output).toContain('code.runTypescript')
        expect(searching.refused, searching.output).toBe(true)
        expect(searching.output).toContain('computer.search')
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-007: refuse half a computer grant', async () => {
        const whole = await validateApp(atelierNordContracts([contractFiler(['computer.read'])]))
        expect(whole.exitCode, whole.text).toBe(0)
        const noTool = await validateApp(atelierNordContracts([contractFiler(['record.create'])]))
        expect(noTool.exitCode).not.toBe(0)
        expect(noTool.text).toContain('requires `computer: { folders }`')
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-008: refuse a path as a granted folder', async () => {
        const refused = await validateApp(
          atelierNordContracts([
            contractFiler(['computer.read'], {}, ['contracts', '/Users/camille/Contracts']),
          ])
        )
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('["agents"][0]["tools"]["computer"]["folders"][1]')
        expect(refused.text).toContain('never a path to one')
      })

      // Two boots of the desktop engine on PostgreSQL, before any server boot:
      // its database is lent to executeQuery only while no server runs.
      // Where clipboard and open are offered, and always held.
      await test.step("APP-AI-AGENT-COMPUTER-TOOLS-020: hold an admin chat's computer.clipboard and computer.open, nothing sent", async () => {
        const desktop = await startDesktopEngine(
          atelierNordContracts([
            contractFiler(['computer.read', 'computer.clipboard', 'computer.open'], {
              permissions: { type: 'agent', trigger: ['admin'] },
              approval: { mode: 'none' },
            } as Partial<AgentConfig>),
          ]),
          {
            adminBootstrap: DESKTOP_OWNER,
            folders: ['contracts', 'contracts-filed'],
            env: ai.getEnv(),
            databaseEngine: 'postgres',
          }
        )
        const api = await ownerApi(playwright, desktop)
        const question = 'Copy the Maison Lefèvre monthly fee so I can paste it in the invoice'
        await ai.seedToolCallResponse(
          question,
          [
            { name: 'computer.clipboard', arguments: { text: '480.00 EUR' } },
            {
              name: 'computer.open',
              arguments: { url: 'https://atelier-nord.example/clients/maison-lefevre' },
            },
          ],
          { once: true }
        )
        await ai.seedResponse(question, 'The copy and the page wait for your approval.', {
          once: true,
        })
        const response = await api.post('/api/ai/chat', {
          data: { message: question, agent: 'contract-filer', sessionId: 'computer-tools-reg-020' },
        })
        expect(response.status(), await response.text()).toBe(200)
        const pending = (await pendingApprovals(executeQuery)).map((approval) => approval.text)
        expect(pending).toHaveLength(2)
        for (const tool of ['computer.clipboard', 'computer.open']) {
          expect(
            pending.some((text) => text.includes(tool)),
            tool
          ).toBe(true)
        }
        expect(
          desktop.requests().filter((sent) => sent.op === 'clipboard' || sent.op === 'open')
        ).toEqual([])
        expect(desktop.opened()).toEqual([])
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-021: hold computer.clipboard and computer.open under approval mode none, the record written', async () => {
        const desktop = await startDesktopEngine(
          atelierNordContracts([
            contractFiler(['computer.clipboard', 'computer.open', 'record.create'], {
              approval: { mode: 'none' },
            } as Partial<AgentConfig>),
          ]),
          {
            adminBootstrap: DESKTOP_OWNER,
            folders: ['contracts', 'contracts-filed'],
            env: ai.getEnv(),
            databaseEngine: 'postgres',
          }
        )
        const api = await ownerApi(playwright, desktop)
        await runFiling(api, ai, 'week 51 desktop', [
          {
            name: 'record.create',
            arguments: {
              table: 'contracts',
              fields: { client: 'Maison Lefèvre', file: 'maison-lefevre-2026.txt' },
            },
          },
          { name: 'computer.clipboard', arguments: { text: 'Maison Lefèvre' } },
          {
            name: 'computer.open',
            arguments: { url: 'https://atelier-nord.example/clients/maison-lefevre' },
          },
        ])
        const records = await executeQuery('SELECT client FROM contracts')
        expect(records.rows.map((row) => row['client'])).toEqual(['Maison Lefèvre'])
        const pending = (await pendingApprovals(executeQuery)).map((approval) => approval.text)
        expect(pending).toHaveLength(2)
        expect(
          desktop.requests().filter((sent) => sent.op === 'clipboard' || sent.op === 'open')
        ).toEqual([])
      })

      // One boot: Contracts and Contracts-filed granted, Bank bound on the server but not granted.
      const iban = 'FR76 3000 6000 0112 3456 7890 189'
      const ibanText = `${CONTRACT_TEXT} Direct debit from ${iban}.`
      const ledgerLines = Array.from({ length: 6000 }, (_, n) => ledgerLine(n)).join('')
      const ledger = `date,label,client,amount\n${ledgerLines}2026-12-31,Closing line LEDGER-END-7781,—,0.00\n`
      const contracts = await makePersonFolder('contracts', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
        'maison-lefevre-debit.txt': ibanText,
        'ledger-2026.csv': ledger,
      })
      const filed = await makePersonFolder('contracts-filed')
      const bank = await makePersonFolder('bank', {
        'statement-2026-11.csv': 'date,label,amount\n2026-11-30,Closing balance,4210.55\n',
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-001: list a granted folder and read a file in it', async () => {
        await startServerWithSchema(
          atelierNordContracts([
            contractFiler(['computer.list', 'computer.read', 'record.create']),
          ]),
          {
            mode: 'spawn',
            env: serverFolderEnv({ contracts, 'contracts-filed': filed, bank }),
          }
        )
        await createAuthenticatedAdmin()
        await runFiling(request, ai, 'week 51', [
          { name: 'computer.list', arguments: { folder: 'contracts' } },
          {
            name: 'computer.read',
            arguments: { folder: 'contracts', path: 'maison-lefevre-2026.txt' },
          },
        ])
        const results = toolResultsOf(await ai.getChatRequests())
        expect(results).toContain('maison-lefevre-2026.txt')
        expect(results).toContain('Monthly fee 480 EUR')
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-019: name each granted folder to the model, never a path', async () => {
        const requests = await ai.getChatRequests()
        const tools = offeredTools(requests)
        expect(tools).toContain('contracts-filed')
        for (const folder of [contracts, filed]) {
          expect(tools).not.toContain(folder.path)
          expect(tools).not.toContain(folder.realPath)
        }
        expect(toolResultsOf(requests)).not.toContain(contracts.realPath)
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-002: refuse a read outside the grant, unread', async () => {
        await runFiling(request, ai, 'week 51 bank', [
          { name: 'computer.read', arguments: { folder: 'bank', path: 'statement-2026-11.csv' } },
          {
            name: 'computer.read',
            arguments: { folder: 'contracts', path: 'maison-lefevre-2026.txt' },
          },
        ])
        const results = toolResultsOf(await ai.getChatRequests())
        expect(results).toContain('"bank"')
        expect(results).not.toContain('Closing balance')
        expect(results).not.toContain('4210.55')
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-026: refuse a folder named as a list, unread', async () => {
        await runFiling(request, ai, 'week 51 bank list', [
          { name: 'computer.read', arguments: { folder: ['bank'], path: 'statement-2026-11.csv' } },
          {
            name: 'computer.read',
            arguments: { folder: 'contracts', path: 'maison-lefevre-2026.txt' },
          },
        ])
        const results = toolResultsOf(await ai.getChatRequests())
        expect(results).toContain('Monthly fee 480 EUR')
        expect(results).not.toContain('Closing balance')
        expect(results).not.toContain('4210.55')
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-003: fail path_refused a path leaving the folder, and carry on', async () => {
        await runFiling(request, ai, 'week 51 climb', [
          {
            name: 'computer.read',
            arguments: { folder: 'contracts', path: '../payroll-2026.txt' },
          },
          {
            name: 'computer.read',
            arguments: { folder: 'contracts', path: 'maison-lefevre-2026.txt' },
          },
        ])
        expect(toolResultsOf(await ai.getChatRequests())).toContain('path_refused')
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-014: keep a read in run history as metadata, never its text', async () => {
        await runFiling(request, ai, 'week 51 debit', [
          {
            name: 'computer.read',
            arguments: { folder: 'contracts', path: 'maison-lefevre-debit.txt' },
          },
        ])
        expect(toolResultsOf(await ai.getChatRequests())).toContain(iban)
        const history = await runHistoryText(executeQuery)
        expect(history).toContain('maison-lefevre-debit.txt')
        expect(history).toContain(sha256Of(ibanText))
        expect(history).not.toContain(iban)
        expect(history).not.toContain('Monthly fee 480 EUR')
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-015: cut a read past the text cap, and say so', async () => {
        await runFiling(request, ai, 'week 51 ledger', [
          { name: 'computer.read', arguments: { folder: 'contracts', path: 'ledger-2026.csv' } },
        ])
        const results = toolResultsOf(await ai.getChatRequests())
        expect(results).toContain('Invoice F-2026-00000')
        expect(results).not.toContain('LEDGER-END-7781')
        expect(results.toLowerCase()).toMatch(/truncated|cut/)
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-016: offer no computer tool with the family off, warned once', async () => {
        const mark = serverOutput().length
        await startServerWithSchema(
          atelierNordContracts([
            contractFiler(['computer.list', 'computer.read', 'record.create']),
          ]),
          {
            mode: 'spawn',
            env: serverFolderEnv({ contracts }, { SOVRIUM_COMPUTER_ACCESS: '' }),
            freshDatabase: true,
          }
        )
        await createAuthenticatedAdmin()
        const before = (await ai.getChatRequests()).length
        await runFiling(request, ai, 'week 52', [
          {
            name: 'record.create',
            arguments: { table: 'contracts', fields: { client: 'Maison Lefèvre' } },
          },
        ])
        const tools = offeredTools((await ai.getChatRequests()).slice(before))
        expect(tools).toContain('record.create')
        expect(tools).not.toContain('computer.')
        const since = serverOutput().slice(mark)
        expect(warningsNaming(since, 'computer_unavailable', 'contract-filer')).toBe(1)
      })

      // One boot: notify and open held, no desktop app, Contracts-filed granted but unbound.
      const late = { mark: 0, before: 0 }

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-017: answer folder_not_bound for an unbound granted folder, warned once', async () => {
        late.mark = serverOutput().length
        await startServerWithSchema(
          atelierNordContracts([
            contractFiler(['computer.list', 'computer.read', 'computer.notify', 'computer.open']),
          ]),
          { mode: 'spawn', env: serverFolderEnv({ contracts }), freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        late.before = (await ai.getChatRequests()).length
        await runFiling(request, ai, 'week 53', [
          { name: 'computer.list', arguments: { folder: 'contracts' } },
          { name: 'computer.list', arguments: { folder: 'contracts-filed' } },
        ])
        const results = toolResultsOf((await ai.getChatRequests()).slice(late.before))
        expect(results).toContain('maison-lefevre-2026.txt')
        expect(results).toContain('folder_not_bound')
        const since = serverOutput().slice(late.mark)
        expect(warningsNaming(since, 'folder_not_bound', 'contracts-filed')).toBe(1)
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-018: offer neither notify nor open without the desktop app, warned once', async () => {
        const tools = offeredTools((await ai.getChatRequests()).slice(late.before))
        expect(tools).toContain('computer.read')
        expect(tools).not.toContain('computer.notify')
        expect(tools).not.toContain('computer.open')
        const since = serverOutput().slice(late.mark)
        expect(warningsNaming(since, 'contract-filer', 'computer.notify')).toBe(1)
      })

      // One boot on a server: an admin-chat filer holding search, read, and the
      // desktop-only clipboard and open tools.
      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-023: offer computer.search but not computer.clipboard without the desktop app, warned once', async () => {
        const searchable = await makePersonFolder('contracts-search', {
          'maison-lefevre-2026.txt': CONTRACT_TEXT,
          'boulangerie-roux-2026.txt': 'Supply agreement with Boulangerie Roux, 2026-12-15.',
        })
        const mark = serverOutput().length
        await startServerWithSchema(
          atelierNordContracts([
            contractFiler(
              ['computer.read', 'computer.search', 'computer.clipboard', 'computer.open'],
              { permissions: { type: 'agent', trigger: ['admin'] } } as Partial<AgentConfig>,
              ['contracts']
            ),
          ]),
          { mode: 'spawn', env: serverFolderEnv({ contracts: searchable }), freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const before = (await ai.getChatRequests()).length
        await runFiling(request, ai, 'week 51 search', [
          { name: 'computer.search', arguments: { folder: 'contracts', query: 'lefevre' } },
        ])
        const requests = (await ai.getChatRequests()).slice(before)
        expect(offeredTools(requests)).toContain('computer.search')
        expect(offeredTools(requests)).not.toContain('computer.clipboard')
        expect(toolResultsOf(requests)).toContain('maison-lefevre-2026.txt')
        expect(toolResultsOf(requests)).not.toContain('boulangerie-roux-2026.txt')
        expect(
          warningsNaming(serverOutput().slice(mark), 'contract-filer', 'computer.clipboard')
        ).toBe(1)
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-025: answer a computer.open call without the desktop app as an unknown tool, nothing held', async () => {
        const question = "Open Maison Lefèvre's client page for me"
        await ai.seedToolCallResponse(
          question,
          [
            {
              name: 'computer.open',
              arguments: { url: 'https://atelier-nord.example/clients/maison-lefevre' },
            },
          ],
          { once: true }
        )
        await ai.seedResponse(question, 'I cannot open pages here.', { once: true })
        const before = (await ai.getChatRequests()).length
        const response = await request.post('/api/ai/chat', {
          data: { message: question, agent: 'contract-filer', sessionId: 'computer-tools-reg-025' },
        })
        expect(response.status(), await response.text()).toBe(200)
        const requests = (await ai.getChatRequests()).slice(before)
        expect(offeredTools(requests)).not.toContain('computer.open')
        expect(toolResultsOf(requests)).toMatch(/unknown tool "computer\.open"/)
        expect(await pendingApprovals(executeQuery)).toEqual([])
      })

      await test.step("APP-AI-AGENT-COMPUTER-TOOLS-006: hold an admin chat's computer.write, move and copy", async () => {
        const chatContracts = await makePersonFolder('contracts-chat', {
          'maison-lefevre-2026.txt': CONTRACT_TEXT,
        })
        const chatFiled = await makePersonFolder('contracts-chat-filed')
        await startServerWithSchema(
          atelierNordContracts([
            contractFiler(['computer.read', 'computer.write', 'computer.move', 'computer.copy'], {
              permissions: { type: 'agent', trigger: ['admin'] },
              approval: { mode: 'none' },
            } as Partial<AgentConfig>),
          ]),
          {
            mode: 'spawn',
            env: serverFolderEnv({ contracts: chatContracts, 'contracts-filed': chatFiled }),
            freshDatabase: true,
          }
        )
        await createAuthenticatedAdmin()
        const question = 'File the Maison Lefèvre agreement under its client'
        await ai.seedToolCallResponse(
          question,
          [
            {
              name: 'computer.write',
              arguments: {
                folder: 'contracts-filed',
                path: 'index.txt',
                content: 'Maison Lefèvre',
              },
            },
            moveOf('maison-lefevre-2026.txt'),
            {
              name: 'computer.copy',
              arguments: { folder: 'contracts', path: 'maison-lefevre-2026.txt', to: 'copy.txt' },
            },
          ],
          { once: true }
        )
        await ai.seedResponse(question, 'Each change waits for your approval.', { once: true })
        const response = await request.post('/api/ai/chat', {
          data: { message: question, agent: 'contract-filer', sessionId: 'computer-tools-reg' },
        })
        expect(response.status(), await response.text()).toBe(200)
        const pending = (await pendingApprovals(executeQuery)).map((approval) => approval.text)
        expect(pending).toHaveLength(3)
        for (const tool of ['computer.write', 'computer.move', 'computer.copy']) {
          expect(
            pending.some((text) => text.includes(tool)),
            tool
          ).toBe(true)
        }
        expect(await chatFiled.names()).toEqual([])
      })

      // One boot: two contracts, moves held whatever the approval mode says.
      const queue = await makePersonFolder('contracts-queue', {
        'maison-lefevre-2026.txt': CONTRACT_TEXT,
        'boulangerie-roux-2026.txt': 'Supply agreement with Boulangerie Roux, 2026-12-15.',
      })
      const queueFiled = await makePersonFolder('contracts-queue-filed')

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-009: hold a move even under approval mode none', async () => {
        await startServerWithSchema(
          atelierNordContracts([
            contractFiler(['computer.move', 'record.create'], {
              approval: { mode: 'none' },
            } as Partial<AgentConfig>),
          ]),
          {
            mode: 'spawn',
            env: serverFolderEnv({ contracts: queue, 'contracts-filed': queueFiled }),
            freshDatabase: true,
          }
        )
        await createAuthenticatedAdmin()
        await runFiling(request, ai, 'Maison Lefèvre', [
          {
            name: 'record.create',
            arguments: {
              table: 'contracts',
              fields: { client: 'Maison Lefèvre', file: 'maison-lefevre-2026.txt' },
            },
          },
          moveOf('maison-lefevre-2026.txt'),
        ])
        const records = await executeQuery('SELECT client FROM contracts')
        expect(records.rows.map((row) => row['client'])).toEqual(['Maison Lefèvre'])
        const pending = await pendingApprovals(executeQuery)
        expect(pending).toHaveLength(1)
        expect(pending[0]?.text).toContain('computer.move')
        expect(await queueFiled.names()).toEqual([])
      })

      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-010: move once approved, stay put once rejected', async () => {
        await runFiling(request, ai, 'Boulangerie Roux', [moveOf('boulangerie-roux-2026.txt')])
        const [lefevre, roux] = await pendingApprovals(executeQuery)
        expect(roux?.text).toContain('boulangerie-roux-2026.txt')
        const approved = await request.post(
          `/api/agents/contract-filer/approvals/${String(lefevre?.id)}/approve`
        )
        const rejected = await request.post(
          `/api/agents/contract-filer/approvals/${String(roux?.id)}/reject`
        )
        expect(approved.ok(), await approved.text()).toBe(true)
        expect(rejected.ok(), await rejected.text()).toBe(true)
        await expect
          .poll(() => queueFiled.has('maison-lefevre-2026.txt'), { timeout: 15_000 })
          .toBe(true)
        expect(await queue.has('boulangerie-roux-2026.txt')).toBe(true)
        expect(await queueFiled.has('boulangerie-roux-2026.txt')).toBe(false)
      })

      // Last: its held email pauses the turn, leaving the run's closing reply unread.
      await test.step('APP-AI-AGENT-COMPUTER-TOOLS-012: hold each email of a reading agent', async () => {
        const contracts = await makePersonFolder('contracts-mailing', {
          'maison-lefevre-2026.txt': CONTRACT_TEXT,
        })
        await startServerWithSchema(
          atelierNordContracts([
            contractFiler(
              ['computer.read', 'email.send'],
              { approval: { mode: 'selective', required: ['email.send'] } } as Partial<AgentConfig>,
              ['contracts']
            ),
          ]),
          { mode: 'spawn', env: serverFolderEnv({ contracts }), freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        await runFiling(request, ai, 'notify Maison Lefèvre', [
          {
            name: 'email.send',
            arguments: {
              to: 'compta@maison-lefevre.example',
              subject: 'Your agreement with Atelier Nord',
              text: 'Monthly fee 480 EUR, notice period 3 months.',
            },
          },
        ])
        const pending = await pendingApprovals(executeQuery)
        expect(pending).toHaveLength(1)
        expect(pending[0]?.text).toContain('email.send')
      })
    }
  )
})
