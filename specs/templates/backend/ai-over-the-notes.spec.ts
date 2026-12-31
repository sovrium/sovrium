/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import { projectNotes } from '@/specs/helpers/project-notes'
import {
  SAM,
  scaffoldTemplate,
  sessionAs,
  signInPage,
  usePostgresTemplate,
  useSeededTemplate,
} from './wrenfield'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the backend template: AI over the notes (area AI)
 *
 * Source: docs/user-stories/template-apps/backend/stories.md (US-TEMPLATE-BACKEND-011)
 * Rows: docs/user-stories/template-apps/backend/stories.md, AI-01 to AI-06
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others. The app boots with the AI mock as its provider.
 */

const ai = new AiTestHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-BACKEND-070 — AI-06 */
async function expectSkillsForCodingAgents(): Promise<void> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    // The scaffold carries the Agent Skills its notes point a coding agent at
    const skill = join(scaffold.dir, '.claude', 'skills', 'sovrium-app', 'SKILL.md')
    expect(existsSync(skill)).toBe(true)
    expect(await projectNotes(scaffold.dir)).toContain('sovrium skills')
  } finally {
    await scaffold.cleanup()
  }
}

/** Ask the Field assistant on /assistant, as `email`, and return the chat region. */
async function askAssistant(page: Page, url: string, email: string, question: string) {
  await signInPage(page, url, email)
  await page.goto(`${url}/assistant`)
  const chat = page.locator('[data-component-type="ai-chat"]')
  await chat.getByTestId('chat-input').fill(question)
  await chat.getByTestId('chat-input').press('Enter')
  return chat
}

/** APP-TEMPLATE-BACKEND-071 — AI-02 */
async function expectAssistantFindsByMeaning(page: Page, url: string): Promise<void> {
  // The notes are embedded as vectors for the assistant, the culvert note among them
  await expect
    .poll(
      async () =>
        (await ai.getEmbeddingRequests()).some((r) =>
          JSON.stringify(r.body).includes('Silt and branches')
        ),
      { timeout: 30_000 }
    )
    .toBe(true)
  // A question that shares no word with the note still reaches it through the passage retrieved
  await ai.seedResponse('flooding', 'The culvert under the north track is half blocked [1].')
  const chat = await askAssistant(page, url, SAM, 'Where does the flooding start?')
  await expect(chat.getByTestId('chat-messages')).toContainText('half blocked')
  const asked = (await ai.getChatRequests()).at(-1)
  expect(JSON.stringify(asked?.messages ?? [])).toContain('Silt and branches')
}

/** APP-TEMPLATE-BACKEND-072 — AI-03 */
async function expectKnowledgeKeptCurrent(url: string): Promise<void> {
  const sam = await sessionAs(url, SAM)
  // A note written now is embedded without anyone rebuilding anything, and again when it changes
  const created = await sam.post('/api/tables/notes/records', {
    data: {
      fields: { title: 'Mink tracks', body: 'Fresh mink tracks in the mud below the sluice.' },
    },
  })
  const { id } = (await created.json()) as { id: string | number }
  try {
    await expect
      .poll(
        async () =>
          (await ai.getEmbeddingRequests()).some((r) =>
            JSON.stringify(r.body).includes('below the sluice')
          ),
        { timeout: 30_000 }
      )
      .toBe(true)
    await sam.patch(`/api/tables/notes/records/${id}`, {
      data: { fields: { body: 'Mink tracks again, now above the sluice gate.' } },
    })
    await expect
      .poll(
        async () =>
          (await ai.getEmbeddingRequests()).some((r) =>
            JSON.stringify(r.body).includes('above the sluice gate')
          ),
        { timeout: 30_000 }
      )
      .toBe(true)
  } finally {
    await sam.delete(`/api/tables/notes/records/${id}`)
  }
}

/** APP-TEMPLATE-BACKEND-073 — AI-04 */
async function expectAnswersWithinReach(page: Page, url: string): Promise<void> {
  // Sam asks about the notes, and is answered from his own and his team's
  await ai.seedResponse('sample bags', 'I found nothing about sample bags in your notes.')
  const chat = await askAssistant(page, url, SAM, 'How many sample bags are left?')
  await expect(chat.getByTestId('chat-messages')).toContainText('nothing about sample bags')
  // The passages handed to the model never include a note he may not read
  const asked = (await ai.getChatRequests()).at(-1)
  expect(JSON.stringify(asked?.messages ?? [])).not.toContain('Twelve left')
  expect(JSON.stringify(asked?.messages ?? [])).not.toContain('Billing sends events')
}

/** APP-TEMPLATE-BACKEND-074 — AI-05 */
async function expectAiSummary(url: string): Promise<void> {
  await ai.seedResponse('Ditch overflowing', 'Overflowing ditch at the east gate after rain.')
  const sam = await sessionAs(url, SAM)
  const created = await sam.post('/api/tables/notes/records', {
    data: {
      fields: {
        title: 'Ditch overflowing',
        body: 'Ditch overflowing at the east gate, water across the track after the night rain.',
      },
    },
  })
  const { id } = (await created.json()) as { id: string | number }
  try {
    // The summary the configured provider wrote lands on the note
    await expect
      .poll(
        async () =>
          String(
            (
              (await (await sam.get(`/api/tables/notes/records/${id}`)).json()) as {
                fields: Record<string, unknown>
              }
            ).fields['summary'] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toBe('Overflowing ditch at the east gate after rain.')
  } finally {
    await sam.delete(`/api/tables/notes/records/${id}`)
  }
}

test.describe('US-TEMPLATE-BACKEND-011: AI over the notes', () => {
  const app = useSeededTemplate(() => ai.getEnv())

  test(
    'APP-TEMPLATE-BACKEND-070: AI-06 · the scaffold carries the Agent Skills a coding agent reads, and its notes say how to refresh them',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded
      // WHEN: .claude/skills and the notes are read
      // THEN: sovrium-app is there, and the notes name sovrium skills
      await expectSkillsForCodingAgents()
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-074: AI-05 · the template writes a summary on each new note through the AI provider the instance is configured with',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the summarise-note automation, its AI step writing notes.summary, the instance on the test provider
      // WHEN: Sam writes Ditch overflowing
      // THEN: the provider summary lands on the note
      await expectAiSummary(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-AI-REGRESSION: the AI the template ships for coding agents',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-BACKEND-074: a summary on each note', async () => {
        await expectAiSummary(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-070: Agent Skills', async () => {
        await expectSkillsForCodingAgents()
      })
    }
  )
})

/**
 * The Field assistant reads the notes as vectors, which the engine builds and
 * keeps current from a table on PostgreSQL only: these criteria boot
 * app.postgres.yaml on a scratch database.
 */
test.describe('US-TEMPLATE-BACKEND-011: AI over the notes, on PostgreSQL', () => {
  const app = usePostgresTemplate(() => ai.getEnv())

  test.fixme(
    'APP-TEMPLATE-BACKEND-071: AI-02 · run on PostgreSQL, the Field assistant holds the notes as vectors and reaches a note by its meaning, from a question that shares none of its words',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the field-assistant agent with the notes title and body as knowledge, its /assistant page
      // WHEN: the notes are embedded, and Sam asks where the flooding starts
      // THEN: the culvert note was embedded, its passage reaches the model, and the answer is shown
      await expectAssistantFindsByMeaning(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-072: AI-03 · run on PostgreSQL, a note written or changed is embedded again for the assistant without anyone rebuilding anything',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the field-assistant knowledge over the notes
      // WHEN: Sam writes Mink tracks, then changes its body
      // THEN: each version of the body is embedded
      await expectKnowledgeKeptCurrent(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-073: AI-04 · run on PostgreSQL, a member asks the Field assistant about the notes, and it answers from the notes she may read and none other',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the /assistant page, the agent triggered by member, reviewer and admin
      // WHEN: Sam asks how many sample bags are left
      // THEN: the answer is shown, and neither Priya own note nor Ines note reaches the model
      await expectAnswersWithinReach(page, app.url())
    }
  )

  // REGRESSION-SPLIT: dialect — the assistant's table knowledge is built on PostgreSQL only
  test(
    'APP-TEMPLATE-BACKEND-AI-PG-REGRESSION: the Field assistant over the notes, on PostgreSQL',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-BACKEND-073: answers within reach', async () => {
        await expectAnswersWithinReach(page, app.url())
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-BACKEND-071, 072
    }
  )
})
