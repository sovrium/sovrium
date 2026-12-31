/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Conversation Management in the Chat
 *
 * Source: docs/user-stories/as-developer/ai/chat/conversations.md
 *
 * Editing a user message or regenerating an answer never overwrites: it adds
 * a sibling, and the conversation's current branch follows the newest one.
 */

/** A quote assistant and its chat page, with the conversation switcher on. */
const quoteApp = (): AppEncoded => ({
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  agents: [
    {
      name: 'quote-agent',
      role: 'member',
      systemPrompt: 'You estimate workshop quotes for Atelier Lumen.',
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      components: [
        { type: 'ai-chat', agent: 'quote-agent', showHistory: true, conversations: true },
      ],
    },
  ],
})

/**
 * The same quote assistant with no page: what the conversation routes alone
 * need. The routes never read `ai-chat.conversations` — that key is the
 * window's switch — so the server criteria boot without it, and without a cast.
 */
const serverApp = (): AppEncoded => ({
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  agents: [
    {
      name: 'quote-agent',
      role: 'member',
      systemPrompt: 'You estimate workshop quotes for Atelier Lumen.',
    },
  ],
})

/** Opens the quotes page, waits for the chat, and opens its conversation list. */
const openConversations = async (page: Page): Promise<Locator> => {
  await page.goto('/quotes')
  await waitForIslandReady(page, '[data-island="ai-chat"]')
  const chat = page.locator('[data-component="ai-chat"]')
  await chat.locator('[data-testid="chat-conversations-trigger"]').click()
  return page.getByRole('navigation', { name: 'Conversations' })
}

interface ConversationMessage {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly content: string
  readonly siblings?: readonly string[]
}

const readConversation = async (
  request: APIRequestContext,
  sessionId: string
): Promise<readonly ConversationMessage[]> => {
  const response = await request.get(`/api/ai/conversations/${sessionId}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { messages: ConversationMessage[] }).messages
}

const ask = async (request: APIRequestContext, message: string, sessionId: string) => {
  const response = await request.post('/api/ai/chat', {
    data: { message, agent: 'quote-agent', sessionId },
  })
  expect(response.status()).toBe(200)
}

/**
 * Ask the quote agent on the stream — the window's transport, the one that
 * carries `parentId` — and read the stream to its end, so the exchange is saved.
 */
const askOnStream = async (
  request: APIRequestContext,
  turn: { readonly message: string; readonly sessionId: string; readonly parentId?: string }
) => {
  const response = await request.post('/api/ai/chat/stream', {
    data: { agent: 'quote-agent', ...turn },
  })
  expect(response.status()).toBe(200)
  expect(await response.text()).toContain('[DONE]')
}

test.describe('US-AI-CHAT-CONVERSATIONS: Find, Edit, Regenerate and Branch Conversations', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-CONV-001: The chat window lists the past conversations of the user with its agent, newest first, and choosing one shows its messages',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A user with two earlier conversations with the quote agent
      await startServerWithSchema(quoteApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('brand workshop', 'A brand workshop is 2,400 EUR.')
      await ai.seedResponse('logo', 'A logo design is 3,600 EUR.')
      await ask(request, 'How much is a brand workshop?', 'conv001-a')
      await ask(request, 'How much is a logo?', 'conv001-b')

      // WHEN: They open the chat page and its conversation list
      const list = await openConversations(page)

      // THEN: Both conversations are listed, newest first, by their titles
      await expect(list.locator('[data-testid="chat-conversation"]')).toHaveText([
        'How much is a logo?',
        'How much is a brand workshop?',
      ])
      await expect(list.getByRole('link')).toHaveCount(2)

      // WHEN: They choose the older one
      await list.getByRole('link', { name: 'How much is a brand workshop?' }).click()

      // THEN: Its turns are the transcript, and the other conversation's are not there
      const transcript = page.locator('[data-component="ai-chat"] [data-testid="chat-messages"]')
      await expect(
        transcript.locator('[data-slot="message"] [data-slot="bubble-content"]')
      ).toHaveText(['How much is a brand workshop?', 'A brand workshop is 2,400 EUR.'])
      await expect(transcript).not.toContainText('A logo design is 3,600 EUR.')
    }
  )

  test(
    'APP-AI-CHAT-CONV-002: Editing a user message starts a new branch from it: the agent answers the new text, and the old branch is kept as a sibling',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A conversation about a three-day workshop
      await startServerWithSchema(serverApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('3 workshop days', 'Three days come to 3,600 EUR.')
      await ai.seedResponse('5 workshop days', 'Five days come to 6,000 EUR.')
      await ask(request, 'Quote for 3 workshop days?', 'conv002')
      const [question] = await readConversation(request, 'conv002')

      // WHEN: The user edits their question to five days
      const edited = await request.post(
        `/api/ai/conversations/conv002/messages/${question?.id}/edit`,
        { data: { content: 'Quote for 5 workshop days?' } }
      )

      // THEN: The agent answered the new text, and was not shown the old exchange
      expect(edited.status()).toBe(200)
      const sent = JSON.stringify((await ai.getLastRequest())?.body.messages)
      expect(sent).toContain('Quote for 5 workshop days?')
      expect(sent).not.toContain('3,600 EUR')

      // AND: The current branch is the edited one, and the original is its sibling
      const messages = await readConversation(request, 'conv002')
      expect(messages.map((m) => m.content)).toEqual([
        'Quote for 5 workshop days?',
        'Five days come to 6,000 EUR.',
      ])
      expect(messages[0]?.siblings).toHaveLength(2)
      expect(messages[0]?.siblings).toContain(question?.id)
    }
  )

  test(
    'APP-AI-CHAT-CONV-003: Regenerating an answer adds a sibling answer to the same question, sent to the model without the old answer',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A question answered once
      await startServerWithSchema(serverApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('workshop days', 'Three days come to 3,600 EUR.', { once: true })
      await ai.seedResponse('workshop days', 'For three days, budget 3,600 EUR excluding VAT.')
      await ask(request, 'Quote for 3 workshop days?', 'conv003')
      const [, firstAnswer] = await readConversation(request, 'conv003')

      // WHEN: The user asks for another answer
      const regenerated = await request.post(
        `/api/ai/conversations/conv003/messages/${firstAnswer?.id}/regenerate`
      )

      // THEN: The model was asked the same question, without its first answer
      expect(regenerated.status()).toBe(200)
      const sent = JSON.stringify((await ai.getLastRequest())?.body.messages)
      expect(sent).toContain('Quote for 3 workshop days?')
      expect(sent).not.toContain('Three days come to 3,600 EUR.')

      // AND: The new answer is current, with the first kept as its sibling
      const messages = await readConversation(request, 'conv003')
      expect(messages[1]?.content).toBe('For three days, budget 3,600 EUR excluding VAT.')
      expect(messages[1]?.siblings).toEqual([firstAnswer?.id, messages[1]?.id])
    }
  )

  test(
    'APP-AI-CHAT-CONV-004: The conversation of another user cannot be edited or regenerated: both answer 404 and nothing changes',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, signIn, request, ai }) => {
      // GIVEN: Alice's conversation
      await startServerWithSchema(serverApp())
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      await ai.seedResponse('workshop days', 'Three days come to 3,600 EUR.')
      await ask(request, 'Quote for 3 workshop days?', 'conv004')
      const [question, answer] = await readConversation(request, 'conv004')

      // WHEN: Bob tries to edit her question and regenerate her answer
      await createAuthenticatedUser({
        email: 'bob@test.example',
        password: 'Pass123!',
        name: 'Bob',
      })
      const edit = await request.post(
        `/api/ai/conversations/conv004/messages/${question?.id}/edit`,
        { data: { content: 'Quote for 0 days' } }
      )
      const regenerate = await request.post(
        `/api/ai/conversations/conv004/messages/${answer?.id}/regenerate`
      )

      // THEN: Both are refused as if the conversation did not exist
      expect(edit.status()).toBe(404)
      expect(regenerate.status()).toBe(404)

      // AND: Alice's conversation is unchanged
      await signIn({ email: 'alice@test.example', password: 'Pass123!' })
      const messages = await readConversation(request, 'conv004')
      expect(messages.map((m) => m.content)).toEqual([
        'Quote for 3 workshop days?',
        'Three days come to 3,600 EUR.',
      ])

      // AND: Alice herself can regenerate it (positive control)
      const own = await request.post(
        `/api/ai/conversations/conv004/messages/${answer?.id}/regenerate`
      )
      expect(own.status()).toBe(200)
    }
  )

  test(
    "APP-AI-CHAT-CONV-005: A turn follows the parent it names only when that is an earlier answer of the caller's own thread; any other parent is ignored and the turn follows the current branch",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, signIn, request, ai }) => {
      // GIVEN: Bob's own conversation about a website
      await startServerWithSchema(serverApp())
      await ai.seedStreamResponse('website', ['A website starts at 9,000 EUR.'])
      await ai.seedStreamResponse('3 workshop days', ['Three days come to 3,600 EUR.'])
      await ai.seedStreamResponse('kickoff', ['The kickoff call adds 300 EUR.'])
      await ai.seedStreamResponse('logo', ['A logo design is 1,800 EUR.'])
      await ai.seedStreamResponse('travel', ['Travel is billed at cost.'])
      await ai.seedStreamResponse('instalments', ['Yes: half upfront, half on delivery.'])
      await ai.seedStreamResponse('on site', ['We run it at your premises.'])
      await ai.seedStreamResponse('lunch', ['Lunch is not included.'])
      await ai.seedStreamResponse('5 workshop days', ['Five days come to 6,000 EUR.'])
      await createAuthenticatedUser({
        email: 'bob@test.example',
        password: 'Pass123!',
        name: 'Bob',
      })
      await askOnStream(request, { message: 'Quote for a website?', sessionId: 'conv005-bob' })
      const [, bobAnswer] = await readConversation(request, 'conv005-bob')

      // AND: Alice's quote thread of two exchanges, and another conversation of hers
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      await askOnStream(request, { message: 'Quote for 3 workshop days?', sessionId: 'conv005' })
      await askOnStream(request, { message: 'Add a 2-hour kickoff call?', sessionId: 'conv005' })
      const [firstQuestion, firstAnswer, secondQuestion] = await readConversation(
        request,
        'conv005'
      )
      await askOnStream(request, { message: 'Quote for a logo?', sessionId: 'conv005-other' })
      const [, otherAnswer] = await readConversation(request, 'conv005-other')

      // WHEN: Alice's next turns each name a parent that is not an answer of this thread:
      // Bob's answer, an answer of her other conversation, an id that names nothing,
      // and a question of this very thread
      const strayParents = [
        { message: 'Is travel included?', parentId: bobAnswer?.id },
        { message: 'Can we pay in two instalments?', parentId: otherAnswer?.id },
        { message: 'Do you run it on site?', parentId: 'msg-that-was-never-written' },
        { message: 'Is lunch provided?', parentId: firstQuestion?.id },
      ]
      for (const turn of strayParents) {
        await askOnStream(request, { ...turn, sessionId: 'conv005' })
      }

      // THEN: Each one was ignored: the turns follow the current branch, one after the
      // other, question then answer, and none of them opened a branch
      const linear = await readConversation(request, 'conv005')
      expect(linear.map((m) => m.content)).toEqual([
        'Quote for 3 workshop days?',
        'Three days come to 3,600 EUR.',
        'Add a 2-hour kickoff call?',
        'The kickoff call adds 300 EUR.',
        'Is travel included?',
        'Travel is billed at cost.',
        'Can we pay in two instalments?',
        'Yes: half upfront, half on delivery.',
        'Do you run it on site?',
        'We run it at your premises.',
        'Is lunch provided?',
        'Lunch is not included.',
      ])
      expect(linear.map((m) => m.role)).toEqual(
        linear.map((_, index) => (index % 2 === 0 ? 'user' : 'assistant'))
      )
      expect(linear.filter((m) => m.siblings !== undefined)).toEqual([])

      // WHEN: She asks again below her FIRST answer, an earlier answer of this thread
      await askOnStream(request, {
        message: 'Quote for 5 workshop days instead?',
        sessionId: 'conv005',
        parentId: firstAnswer?.id,
      })

      // THEN: That turn starts a new branch there, beside the kickoff question
      const branched = await readConversation(request, 'conv005')
      expect(branched.map((m) => m.content)).toEqual([
        'Quote for 3 workshop days?',
        'Three days come to 3,600 EUR.',
        'Quote for 5 workshop days instead?',
        'Five days come to 6,000 EUR.',
      ])
      expect(branched[2]?.siblings).toEqual([secondQuestion?.id, branched[2]?.id])

      // AND: Bob's conversation is exactly as he left it
      await signIn({ email: 'bob@test.example', password: 'Pass123!' })
      const bobs = await readConversation(request, 'conv005-bob')
      expect(bobs.map((m) => m.content)).toEqual([
        'Quote for a website?',
        'A website starts at 9,000 EUR.',
      ])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-CONV-REGRESSION: a user edits a question, regenerates the answer and keeps both branches, and another user can touch none of it',
    { tag: ['@regression', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, signIn, request, ai }) => {
      // GIVEN: Alice's quote conversation, on the quotes page that lists conversations
      await startServerWithSchema(quoteApp())
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      await ai.seedResponse('3 workshop days', 'Three days come to 3,600 EUR.')
      await ai.seedResponse('5 workshop days', 'Five days come to 6,000 EUR.', { once: true })
      await ai.seedResponse('5 workshop days', 'Budget 6,000 EUR for five days.')
      await ask(request, 'Quote for 3 workshop days?', 'reg_conv')

      await test.step('APP-AI-CHAT-CONV-002: editing starts a branch', async () => {
        const [question] = await readConversation(request, 'reg_conv')
        await request.post(`/api/ai/conversations/reg_conv/messages/${question?.id}/edit`, {
          data: { content: 'Quote for 5 workshop days?' },
        })
        const messages = await readConversation(request, 'reg_conv')
        expect(messages[0]?.siblings).toHaveLength(2)
      })

      await test.step('APP-AI-CHAT-CONV-003: regenerating adds a sibling answer', async () => {
        const [, answer] = await readConversation(request, 'reg_conv')
        await request.post(`/api/ai/conversations/reg_conv/messages/${answer?.id}/regenerate`)
        const messages = await readConversation(request, 'reg_conv')
        expect(messages[1]?.content).toBe('Budget 6,000 EUR for five days.')
        expect(messages[1]?.siblings).toHaveLength(2)
      })

      await test.step('APP-AI-CHAT-CONV-004: another user cannot edit it', async () => {
        const [question] = await readConversation(request, 'reg_conv')
        await createAuthenticatedUser({
          email: 'bob@test.example',
          password: 'Pass123!',
          name: 'Bob',
        })
        const edit = await request.post(
          `/api/ai/conversations/reg_conv/messages/${question?.id}/edit`,
          { data: { content: 'Quote for 0 days' } }
        )
        expect(edit.status()).toBe(404)
      })

      await test.step('APP-AI-CHAT-CONV-001: the window lists the conversation and shows it', async () => {
        await signIn({ email: 'alice@test.example', password: 'Pass123!' })
        const list = await openConversations(page)
        await list.getByRole('link', { name: 'Quote for 3 workshop days?' }).click()
        await expect(
          page
            .locator(
              '[data-component="ai-chat"] [data-testid="chat-messages"] [data-slot="message"] [data-slot="bubble-content"]'
            )
            .last()
        ).toHaveText('Budget 6,000 EUR for five days.')
      })

      await test.step('APP-AI-CHAT-CONV-005: a turn branches only below an earlier answer of its own thread', async () => {
        await ai.seedStreamResponse('kickoff', ['The kickoff call adds 300 EUR.'])
        await ai.seedStreamResponse('lunch', ['Lunch is not included.'])
        await ai.seedStreamResponse('travel', ['Travel is billed at cost.'])
        await askOnStream(request, {
          message: 'Add a 2-hour kickoff call?',
          sessionId: 'reg_conv5',
        })
        const [question, answer] = await readConversation(request, 'reg_conv5')
        // A question of the thread is not a parent: the turn follows the current branch
        await askOnStream(request, {
          message: 'Is lunch provided?',
          sessionId: 'reg_conv5',
          parentId: question?.id,
        })
        const linear = await readConversation(request, 'reg_conv5')
        expect(linear.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
        // An earlier answer is: the turn opens a branch below it
        await askOnStream(request, {
          message: 'Is travel included?',
          sessionId: 'reg_conv5',
          parentId: answer?.id,
        })
        const branched = await readConversation(request, 'reg_conv5')
        expect(branched.map((m) => m.content)).toEqual([
          'Add a 2-hour kickoff call?',
          'The kickoff call adds 300 EUR.',
          'Is travel included?',
          'Travel is billed at cost.',
        ])
        expect(branched[2]?.siblings).toHaveLength(2)
      })
    }
  )
})
