/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for who speaks in each turn of an `ai-chat`
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-AI-AI-CHAT-SPEAKERS
 * Source story: docs/user-stories/as-developer/design-system/component-types/ai/ai-chat-speakers.md
 * Schema: src/domain/models/app/pages/components/component-types/ai/ai-chat.ts (`showNames`)
 *
 * Every turn is named for assistive technology (its accessible name is its
 * speaker), whatever the config; `showNames` also writes the names above the
 * turns. The bubble keeps holding exactly the message text, as the chat's main
 * story requires, so a name is never inside the bubble.
 */

const BOOKKEEPER_PROMPT = 'You answer questions about the invoices of Atelier Verdier.'
const QUESTION = 'Is invoice F-2026-041 paid?'
const REPLY = 'Invoice F-2026-041 is still awaiting payment.'
const AGENT_TITLE = 'Atelier Verdier assistant'

const CLAIRE = {
  email: 'claire.martin@atelier-verdier.example',
  password: 'Facture2026!',
  name: 'Claire Martin',
} as const

interface SpeakerOptions {
  readonly showNames?: boolean
  readonly showHistory?: boolean
  readonly agentTitle?: string
  readonly nameClass?: string
}

/** The invoicing workspace of Atelier Verdier, its bookkeeper agent and one chat page. */
const bookkeeperApp = (options: SpeakerOptions = {}) =>
  ({
    name: 'atelier-verdier-assistant',
    ...(options.nameClass !== undefined
      ? { design: { components: { 'ai-chat': { parts: { name: options.nameClass } } } } }
      : {}),
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    agents: [
      {
        name: 'bookkeeper',
        role: 'member',
        systemPrompt: BOOKKEEPER_PROMPT,
        ...(options.agentTitle !== undefined
          ? { embed: { enabled: true, title: options.agentTitle } }
          : {}),
      },
    ],
    pages: [
      {
        name: 'assistant',
        path: '/assistant',
        meta: { lang: 'en-US', title: 'Assistant' },
        components: [
          {
            type: 'container',
            props: { style: 'width: 480px' },
            children: [
              {
                type: 'ai-chat',
                agent: 'bookkeeper',
                placeholder: 'Ask about an invoice…',
                ...(options.showNames === true ? { showNames: true } : {}),
                ...(options.showHistory === true ? { showHistory: true } : {}),
              },
            ],
          },
        ],
      },
    ],
  }) as const

/** Opens the chat page and waits for the panel to mount. */
const openChat = async (page: Page): Promise<Locator> => {
  await page.goto('/assistant')
  await waitForIslandReady(page, '[data-island="ai-chat"]')
  return page.locator('[data-component="ai-chat"]')
}

/** Asks through the composer and waits for the answer to be drawn. */
const expectQuestionAnswered = async (page: Page, chat: Locator): Promise<void> => {
  const answered = page.waitForResponse(
    (incoming) =>
      incoming.request().method() === 'POST' &&
      new URL(incoming.url()).pathname === '/api/ai/chat/stream'
  )
  const input = chat.locator('[data-testid="chat-input"]')
  await input.fill(QUESTION)
  await input.press('Enter')
  expect((await answered).status()).toBe(200)
  await expect(
    chat.locator('[data-testid="chat-messages"] [data-message-role="assistant"]').last()
  ).toContainText(REPLY)
}

/** The text surface of a turn. */
const bubbleOf = (turn: Locator): Locator => turn.locator('[data-slot="bubble-content"]')

/** A visible name, drawn above its turn's bubble and outside it. */
const expectNameAbove = async (turn: Locator, name: string): Promise<void> => {
  const label = turn.getByText(name, { exact: true })
  await expect(label).toBeVisible()
  await expect(bubbleOf(turn).getByText(name)).toHaveCount(0)
  const labelBox = await label.boundingBox()
  const bubbleBox = await bubbleOf(turn).boundingBox()
  expect((labelBox?.y ?? 0) + (labelBox?.height ?? 0)).toBeLessThanOrEqual(bubbleBox?.y ?? 0)
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-AI-AI-CHAT-SPEAKERS: who speaks in each chat turn', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-001: should write the reader account name and the agent title above their turns, outside the bubble',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: a chat that shows names, with an agent titled for the brand, and Claire signed in
      await startServerWithSchema(bookkeeperApp({ showNames: true, agentTitle: AGENT_TITLE }))
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])

      // WHEN: Claire asks about an invoice and the agent answers
      const chat = await openChat(page)
      await expectQuestionAnswered(page, chat)
      const transcript = chat.locator('[data-testid="chat-messages"]')
      const asked = transcript.locator('[data-testid="message-0"]')
      const answered = transcript.locator('[data-testid="message-1"]')

      // THEN: her account's name is written above her turn, and the agent's title above the answer
      await expectNameAbove(asked, CLAIRE.name)
      await expectNameAbove(answered, AGENT_TITLE)

      // AND: each bubble still holds exactly what was said
      await expect(bubbleOf(asked)).toHaveText(QUESTION)
      await expect(bubbleOf(answered)).toHaveText(REPLY)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-002: should name an agent with no title by its name, and name replayed turns as new ones',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: a chat that shows names and replays history, whose agent has no title
      await startServerWithSchema(bookkeeperApp({ showNames: true, showHistory: true }))
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])

      // WHEN: Claire asks a question
      const firstVisit = await openChat(page)
      await expectQuestionAnswered(page, firstVisit)

      // THEN: the answer is named by the agent's name
      const answered = firstVisit.locator('[data-testid="chat-messages"] [data-testid="message-1"]')
      await expectNameAbove(answered, 'bookkeeper')

      // WHEN: she comes back to the page and the conversation is replayed
      const chat = await openChat(page)
      const transcript = chat.locator('[data-testid="chat-messages"]')
      await expect(bubbleOf(transcript.locator('[data-testid="message-1"]'))).toHaveText(REPLY)

      // THEN: the replayed turns carry the same names
      await expectNameAbove(transcript.locator('[data-testid="message-0"]'), CLAIRE.name)
      await expectNameAbove(transcript.locator('[data-testid="message-1"]'), 'bookkeeper')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-003: should name each turn by its speaker for assistive technology without showNames, drawing no name on screen',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: a chat that does not show names, with a titled agent, and Claire signed in
      await startServerWithSchema(bookkeeperApp({ agentTitle: AGENT_TITLE }))
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])

      // WHEN: Claire asks about an invoice and the agent answers
      const chat = await openChat(page)
      await expectQuestionAnswered(page, chat)
      const transcript = chat.locator('[data-testid="chat-messages"]')
      const asked = transcript.locator('[data-testid="message-0"]')
      const answered = transcript.locator('[data-testid="message-1"]')

      // THEN: each turn reads exactly its message, with no name drawn on screen
      await expect(asked).toHaveText(QUESTION)
      await expect(answered).toHaveText(REPLY)

      // AND: assistive technology names each turn by its speaker
      await expect(asked).toHaveAccessibleName(CLAIRE.name)
      await expect(answered).toHaveAccessibleName(AGENT_TITLE)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-004: should land a name part class from the design entry on the name of both turns',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: a brand whose design writes speaker names in small capitals
      await startServerWithSchema(
        bookkeeperApp({
          showNames: true,
          agentTitle: AGENT_TITLE,
          nameClass: 'uppercase tracking-wide',
        })
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])

      // WHEN: Claire asks about an invoice and the agent answers
      const chat = await openChat(page)
      await expectQuestionAnswered(page, chat)
      const transcript = chat.locator('[data-testid="chat-messages"]')

      // THEN: both names carry the brand's classes and are drawn in capitals
      for (const [turn, name] of [
        [transcript.locator('[data-testid="message-0"]'), CLAIRE.name],
        [transcript.locator('[data-testid="message-1"]'), AGENT_TITLE],
      ] as const) {
        const label = turn.getByText(name, { exact: true })
        await expect(label, name).toHaveClass(/\buppercase\b/)
        await expect(label, name).toHaveClass(/\btracking-wide\b/)
        await expect(label, name).toHaveCSS('text-transform', 'uppercase')
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-005: should name a reader whose account has no name You, never by her email',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, signIn, executeQuery, ai }) => {
      // GIVEN: a chat that shows names, and Claire, whose account carries no name
      await startServerWithSchema(bookkeeperApp({ showNames: true, agentTitle: AGENT_TITLE }))
      await createAuthenticatedUser(CLAIRE)
      await executeQuery('UPDATE auth."user" SET name = \'\' WHERE email = $1', [CLAIRE.email])
      await signIn({ email: CLAIRE.email, password: CLAIRE.password })
      await ai.seedStreamResponse('F-2026-041', [REPLY])

      // WHEN: she asks about an invoice and the agent answers
      const chat = await openChat(page)
      await expectQuestionAnswered(page, chat)
      const asked = chat.locator('[data-testid="chat-messages"] [data-testid="message-0"]')

      // THEN: her turn is named You, on screen and for assistive technology
      await expectNameAbove(asked, 'You')
      await expect(asked).toHaveAccessibleName('You')

      // AND: her email appears nowhere in the turn, neither in its text nor in its name
      await expect(asked).not.toContainText(CLAIRE.email)
      await expect(asked).not.toHaveAttribute(
        'aria-label',
        new RegExp(CLAIRE.email.replace('.', '\\.'))
      )
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE test walking every criterion
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-REGRESSION: a reader asks a named chat a question, sees who speaks in each turn, and the name is styled by the design entry; an unnamed chat still tells assistive technology who speaks',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, signIn, executeQuery, ai }) => {
      // Story 1: names shown, a titled agent, the brand's name classes
      {
        await startServerWithSchema(
          bookkeeperApp({
            showNames: true,
            agentTitle: AGENT_TITLE,
            nameClass: 'uppercase tracking-wide',
          })
        )
        await createAuthenticatedUser(CLAIRE)
        await ai.seedStreamResponse('F-2026-041', [REPLY])
        const chat = await openChat(page)
        await expectQuestionAnswered(page, chat)
        const transcript = chat.locator('[data-testid="chat-messages"]')
        const asked = transcript.locator('[data-testid="message-0"]')
        const answered = transcript.locator('[data-testid="message-1"]')

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-001: names above the turns', async () => {
          await expectNameAbove(asked, CLAIRE.name)
          await expectNameAbove(answered, AGENT_TITLE)
          await expect(bubbleOf(asked)).toHaveText(QUESTION)
          await expect(bubbleOf(answered)).toHaveText(REPLY)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-004: the name part is styled', async () => {
          await expect(asked.getByText(CLAIRE.name, { exact: true })).toHaveClass(/\buppercase\b/)
          await expect(answered.getByText(AGENT_TITLE, { exact: true })).toHaveCSS(
            'text-transform',
            'uppercase'
          )
        })
      }

      // Story 2: an untitled agent and replayed history
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-002: untitled agent, replayed names', async () => {
          await startServerWithSchema(bookkeeperApp({ showNames: true, showHistory: true }), {
            freshDatabase: true,
          })
          await createAuthenticatedUser(CLAIRE)
          await ai.seedStreamResponse('F-2026-041', [REPLY])
          const firstVisit = await openChat(page)
          await expectQuestionAnswered(page, firstVisit)
          const chat = await openChat(page)
          const transcript = chat.locator('[data-testid="chat-messages"]')
          await expect(bubbleOf(transcript.locator('[data-testid="message-1"]'))).toHaveText(REPLY)
          await expectNameAbove(transcript.locator('[data-testid="message-0"]'), CLAIRE.name)
          await expectNameAbove(transcript.locator('[data-testid="message-1"]'), 'bookkeeper')
        })
      }

      // Story 3: names not shown, still named for assistive technology
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-003: turns named without showNames', async () => {
          await startServerWithSchema(bookkeeperApp({ agentTitle: AGENT_TITLE }), {
            freshDatabase: true,
          })
          await createAuthenticatedUser(CLAIRE)
          await ai.seedStreamResponse('F-2026-041', [REPLY])
          const chat = await openChat(page)
          await expectQuestionAnswered(page, chat)
          const transcript = chat.locator('[data-testid="chat-messages"]')
          await expect(transcript.locator('[data-testid="message-0"]')).toHaveText(QUESTION)
          await expect(transcript.locator('[data-testid="message-0"]')).toHaveAccessibleName(
            CLAIRE.name
          )
          await expect(transcript.locator('[data-testid="message-1"]')).toHaveAccessibleName(
            AGENT_TITLE
          )
        })
      }

      // Story 4: a reader whose account has no name
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-005: a nameless reader is named You, never by her email', async () => {
          await startServerWithSchema(bookkeeperApp({ showNames: true, agentTitle: AGENT_TITLE }), {
            freshDatabase: true,
          })
          await createAuthenticatedUser(CLAIRE)
          await executeQuery('UPDATE auth."user" SET name = \'\' WHERE email = $1', [CLAIRE.email])
          await signIn({ email: CLAIRE.email, password: CLAIRE.password })
          await ai.seedStreamResponse('F-2026-041', [REPLY])
          const chat = await openChat(page)
          await expectQuestionAnswered(page, chat)
          const asked = chat.locator('[data-testid="chat-messages"] [data-testid="message-0"]')
          await expectNameAbove(asked, 'You')
          await expect(asked).toHaveAccessibleName('You')
          await expect(asked).not.toContainText(CLAIRE.email)
          await expect(asked).not.toHaveAttribute(
            'aria-label',
            new RegExp(CLAIRE.email.replace('.', '\\.'))
          )
        })
      }
    }
  )
})
