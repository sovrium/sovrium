/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import { startFakeMcpServer, type FakeMcpServer } from '@/specs/fixtures/mcp-fake-server'
import { templatePath } from '@/specs/fixtures/templates'
import {
  AMA,
  LEO,
  apiAs,
  listRecords,
  recordBy,
  signIn,
  tableFields,
  useSeededTemplate,
} from './larkspur'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the projects template: AI in the workspace (area AI)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md (US-TEMPLATE-PROJECTS-012)
 * Rows: docs/user-stories/template-apps/projects/stories.md, AI-01 to AI-06
 *
 * Every criterion of this area asserts what the template does with AI, and the
 * regression folds each of them as one step. The app boots with the AI mock as its language model and its speech
 * endpoint, with a fake MCP server (the engine's own test double) standing in
 * for the outside research server the digest agent is allowed, and with the
 * template's knowledge directory as the assistant's knowledge (a scaffolded
 * project reads `./knowledge` from its own directory; the spec's server runs
 * from elsewhere, so it names the directory).
 */

const ai = new AiTestHelper()
const research: { server?: FakeMcpServer } = {}

test.beforeAll(async () => {
  research.server = await startFakeMcpServer({
    serverName: 'research',
    tools: [
      {
        name: 'search_interviews',
        description: 'Search the customer interviews of the research round.',
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string' } },
          required: ['query'],
        },
        annotations: { readOnlyHint: true },
        result: () => 'Twelve interviews; three findings for the roadmap.',
      },
    ],
  })
})

test.afterAll(async () => {
  await research.server?.close()
})

/** A one-second silent WAV, as a recorder writes it. */
function silentWav(): Buffer {
  const samples = 8000
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + samples * 2, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(8000, 24)
  header.writeUInt32LE(16_000, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(samples * 2, 40)
  return Buffer.concat([header, Buffer.alloc(samples * 2)])
}

/**
 * Open the assistant at /assistant and wait until it has replayed the person's
 * earlier conversation, if she has one, so a question typed next is not
 * overwritten by the replay.
 */
async function openAssistant(page: Page, url: string): Promise<Locator> {
  const historyRead = page.waitForResponse(
    (incoming) =>
      incoming.request().method() === 'GET' &&
      new URL(incoming.url()).pathname === '/api/ai/conversations'
  )
  const response = await page.goto(`${url}/assistant`)
  expect(response?.status()).toBe(200)
  const list = (await (await historyRead).json()) as { conversations?: readonly unknown[] }
  const chat = page.locator('[data-component-type="ai-chat"]')
  if ((list.conversations ?? []).length > 0) {
    await expect(chat.getByTestId('chat-messages')).toContainText('Earlier conversation')
  }
  return chat
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-PROJECTS-098 — AI-01 */
async function expectWorkspaceAssistant(page: Page, url: string): Promise<void> {
  await ai.seedResponse(
    'due this week',
    'Three of your tasks are due this week: Draft homepage copy first.'
  )
  await signIn(page, url, LEO)
  // Leo asks in the chat, and the assistant answers there
  const chat = await openAssistant(page, url)
  await chat.getByTestId('chat-input').fill('Which of my tasks are due this week?')
  await chat.getByTestId('chat-input').press('Enter')
  await expect(chat.getByTestId('chat-messages')).toContainText('Three of your tasks are due')
  // The agent behind it reads and writes the workspace, and Leo may start it
  const agents = (await (await (await apiAs(url, LEO)).get('/api/agents')).json()) as {
    items?: readonly { name: string }[]
  }
  expect(JSON.stringify(agents)).toContain('workspace')
}

/** APP-TEMPLATE-PROJECTS-099 — AI-02 */
async function expectSummaryAutofilled(url: string): Promise<void> {
  const summary = (await tableFields(url, 'meeting_notes')).find((f) => f.name === 'summary')
  expect(summary?.type).toMatch(/^ai-/)
  await ai.seedResponse('Pricing review', 'We keep three plans and drop the annual discount.')
  const ama = await apiAs(url, AMA)
  // A note written in the meeting gets its summary filled in by AI
  const created = await ama.post('/api/tables/meeting_notes/records', {
    data: {
      template: null,
      fields: {
        title: 'Pricing review',
        meeting_at: new Date().toISOString(),
        notes: 'We agreed to keep three plans and to drop the annual discount from January.',
      },
    },
  })
  expect(created.status()).toBe(201)
  const { id } = (await created.json()) as { id: string | number }
  try {
    await expect
      .poll(
        async () =>
          String(
            (await listRecords(ama, 'meeting_notes')).find((n) => n.id === id)?.fields['summary'] ??
              ''
          ),
        { timeout: 30_000 }
      )
      .toContain('three plans')
  } finally {
    await ama.delete(`/api/tables/meeting_notes/records/${id}`)
  }
}

/** APP-TEMPLATE-PROJECTS-100 — AI-03 */
async function expectWikiAsKnowledge(page: Page, url: string): Promise<void> {
  await ai.clearRequests()
  await ai.seedResponse('buddy', 'Your onboarding buddy comes from another team.')
  await signIn(page, url, LEO)
  const chat = await openAssistant(page, url)
  await chat.getByTestId('chat-input').fill('Who will be my onboarding buddy?')
  await chat.getByTestId('chat-input').press('Enter')
  await expect(chat.getByTestId('chat-messages')).toContainText('comes from another team')
  // The model answered from the handbook: the onboarding page's words reached it
  const requests = await ai.getChatRequests()
  expect(JSON.stringify(requests)).toContain('paired with someone from another team')
}

/** APP-TEMPLATE-PROJECTS-101 — AI-04 */
async function expectMeetingTranscribed(url: string): Promise<void> {
  await ai.seedTranscription(
    'Ama opened the sync. The homepage copy ships on Friday. Leo takes the tester list.'
  )
  const ama = await apiAs(url, AMA)
  const note = await recordBy(ama, 'meeting_notes', ['title', 'Homepage copy review'])
  try {
    // Ama uploads the recording of the meeting, then adds it to the note's Recording
    const upload = await ama.post('/api/buckets/system/files', {
      multipart: {
        file: { name: 'copy-review.wav', mimeType: 'audio/wav', buffer: silentWav() },
      },
    })
    expect(upload.status()).toBe(201)
    const { key } = (await upload.json()) as { key: string }
    const patched = await ama.patch(`/api/tables/meeting_notes/records/${note.id}`, {
      data: { fields: { recording: [key] } },
    })
    expect(patched.status()).toBe(200)
    // The transcript is written into the note
    await expect
      .poll(
        async () =>
          String(
            (await recordBy(ama, 'meeting_notes', ['title', 'Homepage copy review'])).fields[
              'transcript'
            ] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toContain('The homepage copy ships on Friday')
  } finally {
    await ama.patch(`/api/tables/meeting_notes/records/${note.id}`, {
      data: { fields: { recording: [], transcript: null } },
    })
  }
}

/** APP-TEMPLATE-PROJECTS-102 — AI-05 */
async function expectScheduledAgent(page: Page, url: string): Promise<void> {
  // The skill ships in the template, as a folder of its own beside app.yaml
  const skill = await readFile(
    templatePath('projects', 'skills', 'weekly-review', 'SKILL.md'),
    'utf8'
  )
  expect(skill).toContain('name: weekly-review')
  await ai.clearRequests()
  await ai.seedResponse(
    'review of the past seven days',
    'Week in review: Website refresh is 25% done.'
  )
  const ama = await apiAs(url, AMA)
  // The Monday digest agent, run now as its schedule would. A scheduled run keeps no
  // conversation: it answers completed and is recorded on the activity feed
  const run = await ama.post('/api/agents/weekly-digest/schedule/trigger', { data: {} })
  expect(run.status()).toBe(200)
  expect(((await run.json()) as { status: string }).status).toBe('completed')
  await expect
    .poll(async () => {
      const feed = (await (await ama.get('/api/activity')).json()) as {
        entries?: readonly { action?: string; agentName?: string }[]
      }
      return (feed.entries ?? []).some(
        (entry) => entry.action === 'agent.scheduled' && entry.agentName === 'weekly-digest'
      )
    })
    .toBe(true)
  // The model was given the task of the schedule, and told the skill: its name and what it is for
  const asked = JSON.stringify(await ai.getChatRequests())
  expect(asked).toContain('Write the review of the past seven days')
  expect(asked).toContain('weekly-review')
  expect(asked).toContain('How Larkspur Labs writes a review of a week or of a finished project')
  // A trigger: a project reaching Done gets its wrap-up written by the same agent
  await ai.seedResponse(
    'wrap-up of the project User research round',
    'User research round closed on time: twelve interviews, three findings for the roadmap.'
  )
  const project = await recordBy(ama, 'projects', ['name', 'User research round'])
  try {
    const reopened = await ama.patch(`/api/tables/projects/records/${project.id}`, {
      data: { fields: { status: 'In progress' } },
    })
    expect(reopened.status()).toBe(200)
    const done = await ama.patch(`/api/tables/projects/records/${project.id}`, {
      data: { fields: { status: 'Done' } },
    })
    expect(done.status()).toBe(200)
    await expect
      .poll(
        async () =>
          String(
            (await recordBy(ama, 'projects', ['name', 'User research round'])).fields['wrap_up'] ??
              ''
          ),
        { timeout: 60_000 }
      )
      .toContain('twelve interviews, three findings')
  } finally {
    // Put the project back as seeded: Done, with no wrap-up
    await ama.patch(`/api/tables/projects/records/${project.id}`, {
      data: { fields: { status: 'Done', wrap_up: null } },
    })
  }
  // It reaches the research server the operator declared: connected, its tool listed, and shown
  // to the admin on AI connections
  const status = (await (await ama.get('/api/ai/mcp/client/status')).json()) as {
    enabled: boolean
    servers: readonly { name: string; status?: string }[]
  }
  expect(status.enabled).toBe(true)
  expect(status.servers.find((s) => s.name === 'research')?.status).toBe('connected')
  expect(research.server?.methods()).toContain('tools/list')
  await signIn(page, url, AMA)
  await page.goto(`${url}/ai-connections`)
  await expect(page.locator('main')).toContainText('research')
  // A member reads neither
  expect((await (await apiAs(url, LEO)).get('/api/ai/mcp/client/status')).status()).toBe(404)
}

test.describe('US-TEMPLATE-PROJECTS-012: AI in the workspace', () => {
  const app = useSeededTemplate(() => ({
    ...ai.getEnv(),
    ...ai.getSpeechEnv(),
    MCP_CLIENT_SERVERS: `research=${research.server?.url ?? ''}`,
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
    AI_KNOWLEDGE_DIR: templatePath('projects', 'knowledge'),
  }))

  test(
    'APP-TEMPLATE-PROJECTS-098: AI-01 · a person asks the workspace assistant at /assistant about her work and it answers in the chat',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares a workspace agent over the three tables and /assistant with an ai-chat
      // WHEN: Leo asks which of his tasks are due this week
      // THEN: the chat shows the answer, and the workspace agent is one Leo may start
      await expectWorkspaceAssistant(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-099: AI-02 · a meeting note written in the app gets its summary filled in by AI',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where meeting notes declare an AI summary field over their notes
      // WHEN: Ama writes the Pricing review note
      // THEN: its summary is filled in with what the model wrote
      await expectSummaryAutofilled(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-100: AI-03 · the workspace assistant answers from the handbook, the onboarding page words reaching the model',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the workspace agent holds the wiki as knowledge
      // WHEN: Leo asks who his onboarding buddy will be
      // THEN: the chat answers, and the model was given the onboarding page's sentence
      await expectWikiAsKnowledge(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-101: AI-04 · a recording added to a meeting note is transcribed into the note',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: meeting notes keep a recording, and a workflow transcribes it into the note's transcript
      // WHEN: Ama uploads the recording of the homepage copy review and adds it to the note
      // THEN: the note's transcript holds what was said
      await expectMeetingTranscribed(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-102: AI-05 · the weekly digest agent, holding the weekly-review skill, writes the week in review on its Monday schedule and a project wrap-up when a project is done, and reaches the research server the operator declared',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where weekly-digest holds the shipped weekly-review skill, runs every Monday at nine, names the research MCP server, a project reaching Done runs it, and /ai-connections shows its state
      // WHEN: Ama runs its schedule now, moves User research round back to Done, and reads the AI connections
      // THEN: the run completes and is on the activity feed, the model was given the task and told the skill; the project's wrap-up holds the model's answer; research is connected, and Leo reads neither
      await expectScheduledAgent(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-AI-REGRESSION: AI in the workspace as the template uses it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-PROJECTS-099: an AI summary', async () => {
        await expectSummaryAutofilled(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-101: meetings transcribed', async () => {
        await expectMeetingTranscribed(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-102: a scheduled agent', async () => {
        await expectScheduledAgent(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-098: the workspace assistant', async () => {
        await expectWorkspaceAssistant(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-100: the wiki as knowledge', async () => {
        await expectWikiAsKnowledge(page, app.url())
      })
    }
  )
})
