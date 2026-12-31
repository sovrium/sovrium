/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { AiTestRequest } from '@/specs/fixtures/ai'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Agent Skills
 *
 * Source: docs/user-stories/as-developer/ai/agents/skills.md
 *
 * A skill is a directory holding a SKILL.md (name + description frontmatter,
 * Markdown body) and optional `references/`. The configuration is passed
 * inline here, so skill paths are relative to the server's working directory:
 * each test writes its skills under a directory of its own there and removes
 * it afterwards.
 */

const QUOTE_REVIEW_SKILL = `---
name: quote-review
description: How to review a quote before it is sent — margins, discounts and wording.
---

# Reviewing a quote

1. Check the margin is at least 35 percent on every line.
2. A discount above 10 percent needs the grid in references/discount-grid.md.
3. Never promise a delivery date before the production team confirms it.
`

const DISCOUNT_GRID = `# Discount grid

| Order size | Maximum discount |
| ---------- | ---------------- |
| < 5 kEUR   | 5 %              |
| 5-20 kEUR  | 12 %             |
| > 20 kEUR  | 18 %             |
`

const REFUND_POLICY_SKILL = `---
name: refund-policy
description: When and how a customer is refunded.
---

Refunds are paid within 14 days, to the original payment method only.
`

/** Write a set of skills under a fresh directory; return its relative root. */
const writeSkills = async (
  testId: string,
  skills: Readonly<Record<string, Readonly<Record<string, string>>>>
): Promise<string> => {
  const root = join('test-skills', testId)
  for (const [skill, files] of Object.entries(skills)) {
    for (const [file, content] of Object.entries(files)) {
      const path = join(root, skill, file)
      await mkdir(join(path, '..'), { recursive: true })
      await writeFile(path, content, 'utf-8')
    }
  }
  return root
}

/** Every message text of one provider request, system prompt included. */
const allText = (request: AiTestRequest | undefined): string =>
  [request?.systemPrompt ?? '', ...(request?.messages ?? []).map((m) => m.content)].join('\n')

/** The `tool`-role messages of one provider request. */
const toolMessages = (request: AiTestRequest | undefined): string =>
  (request?.messages ?? [])
    .filter((m) => m.role === 'tool')
    .map((m) => m.content)
    .join('\n')

/** The app: a quote agent with the quote-review skill, a support agent with the refund one. */
const quoteApp = (root: string): AppEncoded => ({
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  agents: [
    {
      name: 'quote-agent',
      role: 'member',
      systemPrompt: 'You prepare and review quotes for Atelier Lumen.',
      skills: [`${root}/quote-review`],
    },
    {
      name: 'support-agent',
      role: 'member',
      systemPrompt: 'You answer customer questions.',
      skills: [`${root}/refund-policy`],
    },
  ],
})

test.describe('US-AI-AGENTS-SKILLS: Give an Agent Skills It Loads on Demand', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    "APP-AI-AGENT-SKILLS-001: Every listed skill's name and description are in the agent's first request; no skill body is",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }, testInfo) => {
      // GIVEN: A quote agent with one skill
      const root = await writeSkills(`skills001-${testInfo.workerIndex}-${Date.now()}`, {
        'quote-review': { 'SKILL.md': QUOTE_REVIEW_SKILL },
        'refund-policy': { 'SKILL.md': REFUND_POLICY_SKILL },
      })
      try {
        await startServerWithSchema(quoteApp(root))
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedResponse('quote', 'Send me the quote and I will review it.')

        // WHEN: A user starts a conversation
        await request.post('/api/ai/chat', {
          data: { message: 'Can you check a quote?', agent: 'quote-agent', sessionId: 'skills001' },
        })

        // THEN: The model knows the skill exists and what it is for…
        const first = (await ai.getChatRequests())[0]
        expect(allText(first)).toContain('quote-review')
        expect(allText(first)).toContain(
          'How to review a quote before it is sent — margins, discounts and wording.'
        )
        // …but has not been given its body, nor another agent's skill
        expect(allText(first)).not.toContain('at least 35 percent')
        expect(allText(first)).not.toContain('refund-policy')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "APP-AI-AGENT-SKILLS-002: When the agent loads a skill, the skill's body reaches the model, and the agent answers from it",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }, testInfo) => {
      // GIVEN: The quote agent, whose model decides to use its skill
      const root = await writeSkills(`skills002-${testInfo.workerIndex}-${Date.now()}`, {
        'quote-review': { 'SKILL.md': QUOTE_REVIEW_SKILL },
        'refund-policy': { 'SKILL.md': REFUND_POLICY_SKILL },
      })
      try {
        await startServerWithSchema(quoteApp(root))
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedToolCallResponse(
          'margin',
          [{ name: 'load_skill', arguments: { name: 'quote-review' } }],
          { once: true }
        )
        await ai.seedResponse(
          'at least 35 percent',
          'Line 3 is at 28 % margin: below our 35 % floor.'
        )

        // WHEN: A user asks something the skill covers
        const response = await request.post('/api/ai/chat', {
          data: {
            message: 'Is a 28 % margin on line 3 acceptable?',
            agent: 'quote-agent',
            sessionId: 'skills002',
          },
        })

        // THEN: The skill's body went back to the model as the tool's result…
        const requests = await ai.getChatRequests()
        expect(toolMessages(requests.at(-1))).toContain(
          'Check the margin is at least 35 percent on every line.'
        )
        // …and the answer came from it
        const body = await response.json()
        expect(body.reply).toBe('Line 3 is at 28 % margin: below our 35 % floor.')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "APP-AI-AGENT-SKILLS-003: A reference file reaches the model only when the agent loads it by the path the skill's body gives",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }, testInfo) => {
      // GIVEN: The quote skill with its discount grid as a reference
      const root = await writeSkills(`skills003-${testInfo.workerIndex}-${Date.now()}`, {
        'quote-review': {
          'SKILL.md': QUOTE_REVIEW_SKILL,
          'references/discount-grid.md': DISCOUNT_GRID,
        },
        'refund-policy': { 'SKILL.md': REFUND_POLICY_SKILL },
      })
      try {
        await startServerWithSchema(quoteApp(root))
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedToolCallResponse(
          '15 % discount',
          [{ name: 'load_skill', arguments: { name: 'quote-review' } }],
          { once: true }
        )
        await ai.seedToolCallResponse(
          'references/discount-grid.md',
          [
            {
              name: 'load_skill',
              arguments: { name: 'quote-review', path: 'references/discount-grid.md' },
            },
          ],
          { once: true }
        )
        await ai.seedResponse(
          'Maximum discount',
          'For a 12 kEUR order the ceiling is 12 %, not 15 %.'
        )

        // WHEN: A user asks about a discount the grid governs
        const response = await request.post('/api/ai/chat', {
          data: {
            message: 'Can I give a 15 % discount on a 12 kEUR order?',
            agent: 'quote-agent',
            sessionId: 'skills003',
          },
        })

        // THEN: The grid was absent until the agent loaded it by path…
        const requests = await ai.getChatRequests()
        expect(requests).toHaveLength(3)
        expect(allText(requests[1])).not.toContain('Maximum discount')
        expect(toolMessages(requests[2])).toContain('| 5-20 kEUR  | 12 %             |')
        // …and the answer came from it
        expect((await response.json()).reply).toBe(
          'For a 12 kEUR order the ceiling is 12 %, not 15 %.'
        )
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "APP-AI-AGENT-SKILLS-004: An agent can load only its own listed skills: a load naming another agent's skill, or a path outside the skill, is refused",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }, testInfo) => {
      // GIVEN: The quote agent, whose model reaches for the support agent's skill
      // and then for a file outside its own skill
      const root = await writeSkills(`skills004-${testInfo.workerIndex}-${Date.now()}`, {
        'quote-review': { 'SKILL.md': QUOTE_REVIEW_SKILL },
        'refund-policy': { 'SKILL.md': REFUND_POLICY_SKILL },
      })
      try {
        await startServerWithSchema(quoteApp(root))
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedToolCallResponse(
          'refund',
          [
            { name: 'load_skill', arguments: { name: 'refund-policy' } },
            {
              name: 'load_skill',
              arguments: { name: 'quote-review', path: '../refund-policy/SKILL.md' },
            },
          ],
          { once: true }
        )
        await ai.seedResponse('refund', 'Refunds are handled by the support team.')

        // WHEN: A user asks the quote agent about refunds
        await request.post('/api/ai/chat', {
          data: { message: 'How do refunds work?', agent: 'quote-agent', sessionId: 'skills004' },
        })

        // THEN: Both loads were refused, and the refund policy never reached the model
        const requests = await ai.getChatRequests()
        const results = toolMessages(requests.at(-1))
        expect(results).toMatch(/not one of this agent's skills/i)
        expect(results).toMatch(/outside the skill/i)
        expect(JSON.stringify(requests)).not.toContain('Refunds are paid within 14 days')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-AI-AGENT-SKILLS-005: A listed skill whose SKILL.md is missing, or has no name or description, stops the boot with a message naming the file',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }, testInfo) => {
      // GIVEN: A skill directory with no SKILL.md, and one whose SKILL.md has no description
      const root = await writeSkills(`skills005-${testInfo.workerIndex}-${Date.now()}`, {
        'quote-review': { 'README.md': '# Quote review\n' },
        'refund-policy': { 'SKILL.md': '---\nname: refund-policy\n---\n\nRefunds in 14 days.\n' },
      })
      try {
        // WHEN: The app boots listing the first
        // THEN: The boot stops, naming the missing file
        await expect(startServerWithSchema(quoteApp(root), { mode: 'spawn' })).rejects.toThrow(
          new RegExp(`${root}/quote-review/SKILL\\.md`)
        )

        // WHEN: The app boots listing only the second
        // THEN: The boot stops, naming the file and what it lacks
        const full = quoteApp(root)
        const onlyRefund: AppEncoded = { ...full, agents: full.agents?.slice(1) }
        await expect(startServerWithSchema(onlyRefund, { mode: 'spawn' })).rejects.toThrow(
          /refund-policy\/SKILL\.md.*description/
        )
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    "APP-AI-AGENT-SKILLS-REGRESSION: a quote agent knows its skill, loads it and its discount grid on demand, and cannot load another agent's skill",
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }, testInfo) => {
      // GIVEN: The quote agent with its skill and reference, the support agent with its own
      const root = await writeSkills(`skillsreg-${testInfo.workerIndex}-${Date.now()}`, {
        'quote-review': {
          'SKILL.md': QUOTE_REVIEW_SKILL,
          'references/discount-grid.md': DISCOUNT_GRID,
        },
        'refund-policy': { 'SKILL.md': REFUND_POLICY_SKILL },
      })
      try {
        await test.step('APP-AI-AGENT-SKILLS-005: a skill without SKILL.md stops the boot', async () => {
          const broken = await writeSkills(`skillsreg-broken-${Date.now()}`, {
            'quote-review': { 'README.md': '# Quote review\n' },
            'refund-policy': { 'SKILL.md': REFUND_POLICY_SKILL },
          })
          try {
            await expect(
              startServerWithSchema(quoteApp(broken), { mode: 'spawn' })
            ).rejects.toThrow(/SKILL\.md/)
          } finally {
            await rm(broken, { recursive: true, force: true })
          }
        })

        await startServerWithSchema(quoteApp(root))
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })

        await test.step('APP-AI-AGENT-SKILLS-001: the skill is known by name and description only', async () => {
          await ai.seedResponse('check a quote', 'Send me the quote.', { once: true })
          await request.post('/api/ai/chat', {
            data: {
              message: 'Can you check a quote?',
              agent: 'quote-agent',
              sessionId: 'reg_s001',
            },
          })
          const first = (await ai.getChatRequests())[0]
          expect(allText(first)).toContain('quote-review')
          expect(allText(first)).not.toContain('at least 35 percent')
        })

        await test.step('APP-AI-AGENT-SKILLS-002: loading the skill hands the model its body', async () => {
          await ai.clearRequests()
          await ai.seedToolCallResponse(
            'margin',
            [{ name: 'load_skill', arguments: { name: 'quote-review' } }],
            { once: true }
          )
          await ai.seedResponse('at least 35 percent', 'Below our 35 % floor.', { once: true })
          await request.post('/api/ai/chat', {
            data: {
              message: 'Is a 28 % margin fine?',
              agent: 'quote-agent',
              sessionId: 'reg_s002',
            },
          })
          expect(toolMessages((await ai.getChatRequests()).at(-1))).toContain('at least 35 percent')
        })

        await test.step('APP-AI-AGENT-SKILLS-003: the reference arrives only when loaded by path', async () => {
          await ai.clearRequests()
          await ai.seedToolCallResponse(
            '15 % discount',
            [
              {
                name: 'load_skill',
                arguments: { name: 'quote-review', path: 'references/discount-grid.md' },
              },
            ],
            { once: true }
          )
          await ai.seedResponse('Maximum discount', 'The ceiling is 12 %.', { once: true })
          await request.post('/api/ai/chat', {
            data: {
              message: 'Can I give a 15 % discount on 12 kEUR?',
              agent: 'quote-agent',
              sessionId: 'reg_s003',
            },
          })
          const requests = await ai.getChatRequests()
          expect(allText(requests[0])).not.toContain('Maximum discount')
          expect(toolMessages(requests.at(-1))).toContain('Maximum discount')
        })

        await test.step("APP-AI-AGENT-SKILLS-004: another agent's skill is refused", async () => {
          await ai.clearRequests()
          await ai.seedToolCallResponse(
            'refund',
            [{ name: 'load_skill', arguments: { name: 'refund-policy' } }],
            { once: true }
          )
          await ai.seedResponse('refund', 'Ask the support team.', { once: true })
          await request.post('/api/ai/chat', {
            data: { message: 'How do refunds work?', agent: 'quote-agent', sessionId: 'reg_s004' },
          })
          expect(JSON.stringify(await ai.getChatRequests())).not.toContain(
            'Refunds are paid within 14 days'
          )
        })
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )
})
