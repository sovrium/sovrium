/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { expect, test } from '@/specs/fixtures/hermetic'
import { asApiKey, buildMcpRequestBody, buildMcpRequestHeaders } from '@/specs/fixtures/mcp'
import {
  AMA,
  CONFIG_PATH,
  LEO,
  apiAs,
  listRecords,
  scaffoldTemplate,
  signIn,
  startReceiver,
  useSeededTemplate,
} from './larkspur'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the projects template: the API and AI clients (area INT)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md (US-TEMPLATE-PROJECTS-011)
 * Rows: docs/user-stories/template-apps/projects/stories.md, INT-01 to INT-08
 *
 * Every criterion of this area asserts what the template ships, and the
 * regression folds each of them as one step.
 *
 * The app boots with its MCP server on, as Connect your AI tells the host to,
 * and with a local receiver standing in for the outside service of the
 * webhook criterion.
 */

const hook: { receiver?: Awaited<ReturnType<typeof startReceiver>> } = {}

test.beforeAll(async () => {
  hook.receiver = await startReceiver()
})

test.afterAll(async () => {
  await hook.receiver?.close()
})

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-PROJECTS-094 — INT-01 */
async function expectRecordsWithAKey(url: string): Promise<void> {
  // Leo creates a key of his own, and a script reads the projects with it
  const created = await (
    await apiAs(url, LEO)
  ).post('/api/auth/api-key/create', {
    data: { name: 'Weekly report script' },
  })
  expect(created.status()).toBe(200)
  const { key } = (await created.json()) as { key: string }
  const script = await request.newContext({ baseURL: url })
  try {
    const response = await script.get('/api/tables/projects/records', {
      headers: { 'x-api-key': key },
    })
    expect(response.status()).toBe(200)
    expect(((await response.json()) as { records: readonly unknown[] }).records).toHaveLength(4)
    // Without the key, nothing
    expect((await script.get('/api/tables/projects/records')).status()).not.toBe(200)
  } finally {
    await script.dispose()
  }
}

/** APP-TEMPLATE-PROJECTS-095 — INT-03 */
async function expectMcpForAiClients(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/connect-ai`)
  const main = page.locator('main')
  await expect(main).toContainText('MCP_ENABLED=true')
  await expect(main).toContainText(`${new URL(url).host}`)
  // Turned on, the MCP endpoint answers, and asks for a key
  const anonymous = await fetch(`${url}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  expect(anonymous.status).toBe(401)
  // The tasks declare nothing for AI: a person's assistant reaches them as
  // that person does, under the same roles
  const tasksYaml = await readFile(
    join(CONFIG_PATH, '..', 'config', 'tables', 'tasks.yaml'),
    'utf8'
  )
  expect(tasksYaml).toContain('name: tasks')
  expect(tasksYaml).not.toContain('aiAccess')
}

/** APP-TEMPLATE-PROJECTS-096 — INT-02 */
async function expectNewTaskSentOut(url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const created = await ama.post('/api/tables/tasks/records', {
    data: { fields: { title: 'Prepare the quarterly review', status: 'To do' } },
  })
  expect(created.status()).toBe(201)
  const { id } = (await created.json()) as { id: string | number }
  try {
    await expect
      .poll(() => JSON.stringify(hook.receiver?.received ?? []), { timeout: 20_000 })
      .toContain('Prepare the quarterly review')
  } finally {
    await ama.delete(`/api/tables/tasks/records/${id}`)
  }
  expect(await listRecords(ama, 'tasks', '&view=tasks_all')).toHaveLength(6)
}

/** APP-TEMPLATE-PROJECTS-097 — INT-08 */
async function expectStatusFunction(url: string): Promise<void> {
  // Leo's key reads the team's own function, which the status screen in the office calls
  const created = await (
    await apiAs(url, LEO)
  ).post('/api/auth/api-key/create', { data: { name: 'Office status screen' } })
  expect(created.status()).toBe(200)
  const { key } = (await created.json()) as { key: string }
  const screen = await request.newContext({ baseURL: url })
  try {
    const answer = await screen.get('/fn/projects/status', { headers: { 'x-api-key': key } })
    expect(answer.status()).toBe(200)
    const body = (await answer.json()) as {
      projects: readonly { name: string; progress: number; status: string }[]
    }
    // Each project with its status and its progress, as the code step computed them
    expect(body.projects).toHaveLength(4)
    expect(body.projects).toContainEqual({
      name: 'Website refresh',
      progress: 25,
      status: 'In progress',
    })
    // Without a key it is answered as an address that does not exist
    expect((await screen.get('/fn/projects/status')).status()).toBe(404)
  } finally {
    await screen.dispose()
  }
}

/** APP-TEMPLATE-PROJECTS-125 — INT-03 */
async function expectAiClientReadsTheTasks(url: string): Promise<void> {
  // The scaffold names the switch the operator turns on
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    expect(await readFile(join(scaffold.dir, '.env.example'), 'utf8')).toMatch(/MCP_ENABLED=/)
  } finally {
    await scaffold.cleanup()
  }
  // With MCP on and Leo's key, an AI client lists what it may read: the tasks among them
  const created = await (
    await apiAs(url, LEO)
  ).post('/api/auth/api-key/create', { data: { name: 'My AI assistant' } })
  const { key } = (await created.json()) as { key: string }
  // The server speaks the 2026-07-28 revision: no initialize handshake, each request carries
  // its protocol version and capabilities (the engine's own MCP fixture builds them)
  const listed = await fetch(`${url}/mcp`, {
    method: 'POST',
    headers: {
      accept: 'application/json, text/event-stream',
      ...buildMcpRequestHeaders('tools/list', undefined, asApiKey(key)),
    },
    body: JSON.stringify(buildMcpRequestBody(1, 'tools/list')),
  })
  expect(listed.status).toBe(200)
  const tools = await listed.text()
  expect(tools).toMatch(/tasks/)
  expect(tools).toMatch(/projects/)
  expect(tools).toMatch(/meeting_notes/)
}

test.describe('US-TEMPLATE-PROJECTS-011: The API and AI clients', () => {
  const app = useSeededTemplate(() => ({
    MCP_ENABLED: 'true',
    TASKS_WEBHOOK_URL: `${hook.receiver?.url ?? ''}/tasks`,
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: '127.0.0.1',
  }))

  test(
    'APP-TEMPLATE-PROJECTS-094: INT-01 · a member creates an API key, and a script reads the projects with it and not without',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Leo, signed in
      // WHEN: he creates a key and a script reads the projects with and without it
      // THEN: four projects with the key, a refusal without
      await expectRecordsWithAKey(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-095: INT-03 · Connect your AI says how to turn MCP on for this server, whose endpoint then asks an AI client for a key',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the app started with MCP_ENABLED=true
      // WHEN: Leo reads Connect your AI and a client calls /mcp without a key
      // THEN: the page names the switch and this server, and the endpoint answers 401
      await expectMcpForAiClients(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-096: INT-02 · the template sends each new task to the outside service at TASKS_WEBHOOK_URL',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, which declares a webhook on new tasks
      // WHEN: Ama adds Prepare the quarterly review
      // THEN: the service receives it
      await expectNewTaskSentOut(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-097: INT-08 · the team own function at /fn/projects/status answers each project status and progress to a caller with a key, and nobody else',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, which declares a function endpoint projects/status, signed in by session or key, computed by a code step
      // WHEN: the office status screen calls it with Leo's key, then without a key
      // THEN: four projects, Website refresh In progress at 25; without a key, 404
      await expectStatusFunction(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-125: INT-03 · with MCP turned on as the scaffold says, an AI client holding a person key lists the projects, the tasks and the meeting notes',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where template.yaml names MCP_ENABLED and the app starts with it on
      // WHEN: the scaffold's .env.example is read, and a client lists the MCP tools with Leo's key
      // THEN: MCP_ENABLED is there, and the tools cover the three tables
      await expectAiClientReadsTheTasks(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-INT-REGRESSION: the API and the AI clients as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-PROJECTS-096: new tasks sent out', async () => {
        await expectNewTaskSentOut(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-094: records with a key', async () => {
        await expectRecordsWithAKey(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-095: MCP for AI clients', async () => {
        await expectMcpForAiClients(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-097: the status function', async () => {
        await expectStatusFunction(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-125: an AI client reads the tasks', async () => {
        await expectAiClientReadsTheTasks(app.url())
      })
    }
  )
})
