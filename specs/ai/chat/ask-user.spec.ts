/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  eventNames,
  eventsOfType,
  parseChatStream,
  streamedText,
} from '@/specs/fixtures/ai-stream-events'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { AiTestRequest } from '@/specs/fixtures/ai'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Agents Asking the User
 *
 * Source: docs/user-stories/as-developer/ai/chat/ask-user.md
 *
 * `ask_user` is a built-in tool shaped like MCP elicitation's form mode: a
 * message plus a FLAT schema of primitive fields. Calling it pauses the turn
 * (an `elicit` event, then `done` with `awaiting_input`); answering it resumes
 * the turn with the answer as the tool's result.
 */

/** The question the booking agent asks: a choice, a date, and an optional note. */
const VISIT_QUESTION = {
  message: 'Which visit should I book for you?',
  requestedSchema: {
    type: 'object',
    properties: {
      service: {
        type: 'string',
        title: 'Service',
        enum: ['Site survey', 'Design workshop', 'Final handover'],
      },
      date: { type: 'string', title: 'Preferred date', format: 'date' },
      note: { type: 'string', title: 'Anything we should know?' },
    },
    required: ['service', 'date'],
  },
}

/** An app with a booking agent and a chat page for it. */
const bookingApp = () => ({
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  agents: [
    {
      name: 'booking-agent',
      role: 'member',
      systemPrompt: 'You book visits for Atelier Lumen customers. Ask before you assume.',
    },
  ],
  pages: [
    {
      name: 'book',
      path: '/book',
      components: [{ type: 'ai-chat' as const, agent: 'booking-agent' }],
    },
  ],
})

/** The `tool`-role messages of one provider request. */
const toolMessages = (request: AiTestRequest | undefined): string =>
  (request?.messages ?? [])
    .filter((m) => m.role === 'tool')
    .map((m) => m.content)
    .join('\n')

/** Opens the booking page and waits for its chat to mount. */
const openBookingChat = async (page: Page): Promise<Locator> => {
  await page.goto('/book')
  await waitForIslandReady(page, '[data-island="ai-chat"]')
  return page.locator('[data-component="ai-chat"]')
}

test.describe('US-AI-CHAT-ASK-USER: An Agent Asks a Structured Question and Waits for the Answer', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-ASK-001: When the agent asks the user, the stream emits an elicit event with the message and the flat schema, and the turn waits',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: The booking agent, whose model asks which visit to book
      await startServerWithSchema(bookingApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse(
        'book a visit',
        [{ name: 'ask_user', arguments: VISIT_QUESTION }],
        { once: true }
      )

      // WHEN: A customer asks for a visit
      const response = await request.post('/api/ai/chat/stream', {
        data: {
          message: 'I would like to book a visit',
          agent: 'booking-agent',
          sessionId: 'ask001',
        },
      })

      // THEN: The stream carries the question, then ends waiting for input
      const events = parseChatStream(await response.text())
      expect(eventNames(events).filter((name) => name !== 'message')).toEqual(['elicit', 'done'])
      const [elicit] = eventsOfType(events, 'elicit')
      expect(elicit).toMatchObject(VISIT_QUESTION)
      expect(typeof elicit?.['elicitationId']).toBe('string')
      expect(eventsOfType(events, 'done')[0]).toMatchObject({ stopReason: 'awaiting_input' })

      // AND: The model is not asked again until the customer answers
      expect(await ai.getChatRequests()).toHaveLength(1)
    }
  )

  test(
    "APP-AI-CHAT-ASK-002: An accepted answer reaches the model as the tool's result and the resumed turn streams the agent's reply",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A turn paused on the visit question
      await startServerWithSchema(bookingApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse(
        'book a visit',
        [{ name: 'ask_user', arguments: VISIT_QUESTION }],
        { once: true }
      )
      await ai.seedStreamResponse('Design workshop', ['Booked: design workshop', ' on 2026-11-04.'])
      const paused = parseChatStream(
        await (
          await request.post('/api/ai/chat/stream', {
            data: {
              message: 'I would like to book a visit',
              agent: 'booking-agent',
              sessionId: 'ask002',
            },
          })
        ).text()
      )
      const elicitationId = String(eventsOfType(paused, 'elicit')[0]?.['elicitationId'])

      // WHEN: The customer answers the form
      const resumed = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
        data: {
          action: 'accept',
          content: {
            service: 'Design workshop',
            date: '2026-11-04',
            note: 'Second floor, no lift.',
          },
        },
      })

      // THEN: The model received the answer as the result of its question…
      expect(resumed.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(2)
      const result = toolMessages(requests[1])
      expect(result).toContain('"action":"accept"')
      expect(result).toContain('Design workshop')
      expect(result).toContain('2026-11-04')

      // …and the resumed turn streamed the agent's reply
      const events = parseChatStream(await resumed.text())
      expect(streamedText(events)).toBe('Booked: design workshop on 2026-11-04.')
      expect(eventsOfType(events, 'done')[0]).toMatchObject({ stopReason: 'end' })
    }
  )

  test(
    'APP-AI-CHAT-ASK-003: A skipped question reaches the model as declined, and the agent continues without the answer',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A turn paused on the visit question
      await startServerWithSchema(bookingApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse(
        'book a visit',
        [{ name: 'ask_user', arguments: VISIT_QUESTION }],
        { once: true }
      )
      await ai.seedStreamResponse('decline', ['No problem — call us when you are ready.'])
      const paused = parseChatStream(
        await (
          await request.post('/api/ai/chat/stream', {
            data: {
              message: 'I would like to book a visit',
              agent: 'booking-agent',
              sessionId: 'ask003',
            },
          })
        ).text()
      )
      const elicitationId = String(eventsOfType(paused, 'elicit')[0]?.['elicitationId'])

      // WHEN: The customer skips the question
      const resumed = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
        data: { action: 'decline' },
      })

      // THEN: The model was told the customer declined, with no content…
      const result = toolMessages((await ai.getChatRequests())[1])
      expect(result).toContain('"action":"decline"')
      expect(result).not.toContain('"content"')

      // …and the agent carried on
      expect(streamedText(parseChatStream(await resumed.text()))).toBe(
        'No problem — call us when you are ready.'
      )
    }
  )

  test(
    'APP-AI-CHAT-ASK-004: An answer missing a required field or outside the offered choices is refused with 400 and the question stays open',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A turn paused on the visit question
      await startServerWithSchema(bookingApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse(
        'book a visit',
        [{ name: 'ask_user', arguments: VISIT_QUESTION }],
        { once: true }
      )
      await ai.seedStreamResponse('Site survey', ['Booked: site survey.'])
      const paused = parseChatStream(
        await (
          await request.post('/api/ai/chat/stream', {
            data: {
              message: 'I would like to book a visit',
              agent: 'booking-agent',
              sessionId: 'ask004',
            },
          })
        ).text()
      )
      const elicitationId = String(eventsOfType(paused, 'elicit')[0]?.['elicitationId'])

      // WHEN: The answer leaves out the required date
      const missing = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
        data: { action: 'accept', content: { service: 'Site survey' } },
      })
      // AND: The answer names a service that was not offered
      const offList = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
        data: { action: 'accept', content: { service: 'Roof repair', date: '2026-11-04' } },
      })

      // THEN: Both are refused, naming the field, and the model was not called
      expect(missing.status()).toBe(400)
      expect(await missing.text()).toContain('date')
      expect(offList.status()).toBe(400)
      expect(await offList.text()).toContain('service')
      expect(await ai.getChatRequests()).toHaveLength(1)

      // AND: The question is still open — a valid answer is accepted
      const valid = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
        data: { action: 'accept', content: { service: 'Site survey', date: '2026-11-04' } },
      })
      expect(valid.status()).toBe(200)
    }
  )

  test(
    'APP-AI-CHAT-ASK-005: A question with a nested field is not shown to the user; the model is told the fields must be flat',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A model that asks for an address as a nested object
      await startServerWithSchema(bookingApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse(
        'book a visit',
        [
          {
            name: 'ask_user',
            arguments: {
              message: 'Where is the site?',
              requestedSchema: {
                type: 'object',
                properties: {
                  address: {
                    type: 'object',
                    properties: { street: { type: 'string' }, city: { type: 'string' } },
                  },
                },
              },
            },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('flat', ['Which city is the site in?'])

      // WHEN: A customer asks for a visit
      const response = await request.post('/api/ai/chat/stream', {
        data: {
          message: 'I would like to book a visit',
          agent: 'booking-agent',
          sessionId: 'ask005',
        },
      })

      // THEN: No question reached the customer…
      const events = parseChatStream(await response.text())
      expect(eventsOfType(events, 'elicit')).toHaveLength(0)

      // …the model was told why, and asked in prose instead
      expect(toolMessages((await ai.getChatRequests())[1])).toMatch(/flat/i)
      expect(streamedText(events)).toBe('Which city is the site in?')
    }
  )

  test(
    'APP-AI-CHAT-ASK-006: Only the user whose conversation it is can answer a question; anyone else gets 404',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, signIn, request, ai }) => {
      // GIVEN: Alice's turn paused on the visit question
      await startServerWithSchema(bookingApp())
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      await ai.seedToolCallResponse(
        'book a visit',
        [{ name: 'ask_user', arguments: VISIT_QUESTION }],
        { once: true }
      )
      await ai.seedStreamResponse('decline', ['Understood, I will not book anything.'])
      const paused = parseChatStream(
        await (
          await request.post('/api/ai/chat/stream', {
            data: {
              message: 'I would like to book a visit',
              agent: 'booking-agent',
              sessionId: 'ask006',
            },
          })
        ).text()
      )
      const elicitationId = String(eventsOfType(paused, 'elicit')[0]?.['elicitationId'])

      // WHEN: Bob answers it
      await createAuthenticatedUser({
        email: 'bob@test.example',
        password: 'Pass123!',
        name: 'Bob',
      })
      const asBob = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
        data: { action: 'accept', content: { service: 'Site survey', date: '2026-11-04' } },
      })
      const unknown = await request.post('/api/ai/chat/elicitations/elc_does_not_exist', {
        data: { action: 'decline' },
      })

      // THEN: Bob gets the answer an unknown question gets, and the turn did not resume
      expect(asBob.status()).toBe(404)
      expect(await asBob.text()).toBe(await unknown.text())
      expect(await ai.getChatRequests()).toHaveLength(1)

      // AND: The question is still Alice's to answer (positive control)
      await signIn({ email: 'alice@test.example', password: 'Pass123!' })
      const asAlice = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
        data: { action: 'decline' },
      })
      expect(asAlice.status()).toBe(200)
    }
  )

  test(
    'APP-AI-CHAT-ASK-007: An agent run by an automation is not offered ask_user',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: The booking agent run by a nightly automation, with no one to answer
      await startServerWithSchema({
        ...bookingApp(),
        automations: [
          {
            name: 'nightly-booking',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'bookingAgent',
                type: 'ai',
                operator: 'agent',
                props: { agent: 'booking-agent', task: 'Confirm tomorrow’s visits.' },
              },
              respondWithStepOutput('{{steps.bookingAgent}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await ai.seedResponse('visits', 'All visits confirmed.')

      // WHEN: The automation runs
      await request.post('/api/automations/nightly-booking/webhook', { data: {} })

      // THEN: The model was not offered ask_user
      const first = (await ai.getChatRequests())[0]
      const offered = ((first?.tools ?? []) as { function?: { name?: string } }[]).map(
        (tool) => tool.function?.name
      )
      expect(first).toBeDefined()
      expect(offered).not.toContain('ask_user')

      // AND: The same agent IS offered it when a person chats with it (positive control)
      await ai.clearRequests()
      await ai.seedResponse('tomorrow', 'You have two visits tomorrow.')
      await request.post('/api/ai/chat', {
        data: { message: 'What is booked tomorrow?', agent: 'booking-agent', sessionId: 'ask007' },
      })
      const chatTools = (
        ((await ai.getChatRequests())[0]?.tools ?? []) as { function?: { name?: string } }[]
      ).map((tool) => tool.function?.name)
      expect(chatTools).toContain('ask_user')
    }
  )

  test(
    "APP-AI-CHAT-ASK-008: In the chat window, the question renders inside the agent's turn as a questionnaire in agent mode, one screen per field, and sending the answers resumes the turn with the agent's reply",
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A customer on the booking page, and an agent that asks before booking
      await startServerWithSchema(bookingApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse(
        'book a visit',
        [{ name: 'ask_user', arguments: VISIT_QUESTION }],
        { once: true }
      )
      await ai.seedStreamResponse('Design workshop', ['Booked: design workshop on 2026-11-04.'])
      const chat = await openBookingChat(page)

      // WHEN: The customer asks for a visit
      await chat.locator('[data-testid="chat-input"]').fill('I would like to book a visit')
      await chat.locator('[data-testid="chat-input"]').press('Enter')

      // THEN: The agent's turn holds the question as an agent-mode questionnaire
      const turn = chat
        .locator(
          '[data-testid="chat-messages"] [data-slot="message"][data-message-role="assistant"]'
        )
        .last()
      const question = turn.locator('[data-testid="chat-elicitation"]')
      await expect(question).toHaveAttribute('data-slot', 'questionnaire')
      await expect(question).toHaveAttribute('data-mode', 'agent')
      await expect(question.locator('[data-slot="questionnaire-message"]')).toHaveText(
        'Which visit should I book for you?'
      )

      // AND: The first screen offers the three services as choices
      await expect(question.locator('legend')).toHaveText('Service')
      await expect(question.getByRole('radio')).toHaveCount(3)

      // WHEN: The customer picks one, gives a date, and leaves the optional note empty
      const sent = page.waitForRequest(
        (outgoing) =>
          outgoing.method() === 'POST' &&
          /^\/api\/ai\/chat\/elicitations\/[^/]+$/.test(new URL(outgoing.url()).pathname)
      )
      await question.getByRole('radio', { name: 'Design workshop' }).click()
      await expect(question.locator('legend')).toHaveText('Preferred date')
      await question.getByLabel('Preferred date').fill('2026-11-04')
      await question.getByRole('button', { name: 'Next' }).click()
      await expect(question.locator('legend')).toHaveText('Anything we should know?')
      await question.getByRole('button', { name: 'Skip' }).click()

      // THEN: The answers go back to the turn as one accepted answer, the note left out
      expect(JSON.parse((await sent).postData() ?? '{}')).toEqual({
        action: 'accept',
        content: { service: 'Design workshop', date: '2026-11-04' },
      })

      // AND: The questionnaire gives way to a line with the answers, and the reply lands
      await expect(question).toHaveCount(0)
      await expect(turn.locator('[data-testid="chat-elicitation-answered"]')).toHaveText(
        'Answered: Design workshop · 2026-11-04'
      )
      await expect(
        chat.locator('[data-message-role="assistant"] [data-slot="bubble-content"]').last()
      ).toHaveText('Booked: design workshop on 2026-11-04.')
    }
  )

  test(
    'APP-AI-CHAT-ASK-009: In the chat window, Decline on the questionnaire sends a declined answer, and the agent continues without it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: The booking agent asking the visit question, and a reply for a refusal
      await startServerWithSchema(bookingApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse(
        'book a visit',
        [{ name: 'ask_user', arguments: VISIT_QUESTION }],
        { once: true }
      )
      await ai.seedStreamResponse('decline', [
        'No problem, call us on 01 99 00 45 67 when you are ready.',
      ])
      const chat = await openBookingChat(page)
      await chat.locator('[data-testid="chat-input"]').fill('I would like to book a visit')
      await chat.locator('[data-testid="chat-input"]').press('Enter')
      const question = chat.locator('[data-testid="chat-elicitation"]')
      await expect(question).toBeVisible()

      // WHEN: The customer declines the whole question
      const sent = page.waitForRequest(
        (outgoing) =>
          outgoing.method() === 'POST' &&
          /^\/api\/ai\/chat\/elicitations\/[^/]+$/.test(new URL(outgoing.url()).pathname)
      )
      await question.getByRole('button', { name: 'Decline' }).click()

      // THEN: A declined answer is sent, with no content
      expect(JSON.parse((await sent).postData() ?? '{}')).toEqual({ action: 'decline' })

      // AND: The question gives way to a Declined line, and the agent carries on
      await expect(question).toHaveCount(0)
      await expect(chat.locator('[data-testid="chat-elicitation-answered"]')).toHaveText('Declined')
      await expect(
        chat.locator('[data-message-role="assistant"] [data-slot="bubble-content"]').last()
      ).toHaveText('No problem, call us on 01 99 00 45 67 when you are ready.')
      await expect(chat.locator('[data-testid="chat-send"]')).toBeVisible()
    }
  )

  test(
    'APP-AI-CHAT-ASK-010: A cancelled question closes without asking the agent again; the paused turn stays in the history marked cancelled, and the next message is answered',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A turn paused on the visit question
      await startServerWithSchema(bookingApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse(
        'book a visit',
        [{ name: 'ask_user', arguments: VISIT_QUESTION }],
        { once: true }
      )
      await ai.seedStreamResponse('opening hours', ['We open at 9:00 on weekdays.'])
      const paused = parseChatStream(
        await (
          await request.post('/api/ai/chat/stream', {
            data: {
              message: 'I would like to book a visit',
              agent: 'booking-agent',
              sessionId: 'ask010',
            },
          })
        ).text()
      )
      const elicitationId = String(eventsOfType(paused, 'elicit')[0]?.['elicitationId'])
      expect(await ai.getChatRequests()).toHaveLength(1)

      // WHEN: The customer sends a new message instead of answering — the window
      // cancels the open question, then sends the message
      const cancelled = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
        data: { action: 'cancel' },
      })
      const next = await request.post('/api/ai/chat/stream', {
        data: {
          message: 'What are your opening hours?',
          agent: 'booking-agent',
          sessionId: 'ask010',
        },
      })

      // THEN: The provider was asked nothing for the cancelled turn — only the new message
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(2)
      expect(requests[1]?.userMessage).toBe('What are your opening hours?')
      for (const sent of requests) {
        expect(toolMessages(sent)).not.toContain('"action":"cancel"')
      }

      // AND: The cancel closed the question and streamed no reply of its own
      expect(cancelled.ok()).toBe(true)
      expect(eventsOfType(parseChatStream(await cancelled.text()), 'content')).toHaveLength(0)

      // AND: The new message got its answer
      expect(streamedText(parseChatStream(await next.text()))).toBe('We open at 9:00 on weekdays.')

      // AND: The history keeps the original message and the question, marked cancelled
      const history = await request.get('/api/ai/conversations/ask010')
      expect(history.status()).toBe(200)
      const { messages } = (await history.json()) as {
        messages: {
          role: string
          content: string
          elicitation?: { message?: string; state?: string }
        }[]
      }
      expect(messages.map((m) => m.content)).toContain('I would like to book a visit')
      const question = messages.find((m) => m.elicitation !== undefined)
      expect(question?.role).toBe('assistant')
      expect(question?.elicitation).toMatchObject({
        message: VISIT_QUESTION.message,
        state: 'cancelled',
      })
      expect(messages.map((m) => m.content)).toContain('We open at 9:00 on weekdays.')
    }
  )

  test(
    'APP-AI-CHAT-ASK-011: In the chat window, a question the server no longer holds gives way to a closed marker, while a refused answer keeps the questionnaire open',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: The booking agent asking the visit question in the window
      await startServerWithSchema(bookingApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse(
        'book a visit',
        [{ name: 'ask_user', arguments: VISIT_QUESTION }],
        { once: true }
      )
      await ai.seedStreamResponse('Site survey', ['Booked: site survey on 2026-11-10.'])
      const chat = await openBookingChat(page)
      const paused = page.waitForResponse(
        (incoming) =>
          incoming.request().method() === 'POST' &&
          new URL(incoming.url()).pathname === '/api/ai/chat/stream'
      )
      await chat.locator('[data-testid="chat-input"]').fill('I would like to book a visit')
      await chat.locator('[data-testid="chat-input"]').press('Enter')
      const question = chat.locator('[data-testid="chat-elicitation"]')
      await expect(question).toBeVisible()
      const elicitationId = String(
        eventsOfType(parseChatStream(await (await paused).text()), 'elicit')[0]?.['elicitationId']
      )

      // AND: The first answer sent from the window is refused as not fitting the question
      const answers = /^\/api\/ai\/chat\/elicitations\/[^/]+$/
      await page.route(
        (url) => answers.test(url.pathname),
        (route) =>
          route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              error: 'Choose one of the offered services.',
              code: 'VALIDATION_ERROR',
              field: 'service',
            }),
          }),
        { times: 1 }
      )

      // WHEN: The customer answers in the window and the answer is refused
      await question.getByRole('radio', { name: 'Design workshop' }).click()
      await question.getByLabel('Preferred date').fill('2026-11-04')
      await question.getByRole('button', { name: 'Next' }).click()
      await question.getByRole('button', { name: 'Skip' }).click()

      // THEN: The questionnaire stays open, with the refusal as the field's error
      // (the control that separates "a refusal keeps it open" from "any failure closes it")
      await expect(question).toContainText('Choose one of the offered services.')
      await expect(question.getByRole('button', { name: 'Decline' })).toBeEnabled()
      await expect(chat.locator('[data-testid="chat-elicitation-closed"]')).toHaveCount(0)

      // AND: The customer answers the same question from another tab, so the server no
      // longer holds it
      const elsewhere = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
        data: { action: 'accept', content: { service: 'Site survey', date: '2026-11-10' } },
      })
      expect(elsewhere.status()).toBe(200)
      await elsewhere.text()

      // WHEN: The customer declines the question still shown in the window
      const closed = page.waitForResponse((incoming) =>
        answers.test(new URL(incoming.url()).pathname)
      )
      await question.getByRole('button', { name: 'Decline' }).click()
      expect((await closed).status()).toBe(409)

      // THEN: The questionnaire gives way to a marker saying the question is closed
      await expect(question).toHaveCount(0)
      await expect(chat.locator('[data-testid="chat-elicitation-closed"]')).toHaveText(
        'This question is closed. Ask again if you still need it.'
      )

      // AND: The server's own sentence is not shown, and no failure line is drawn
      await expect(chat).not.toContainText('can no longer be answered')
      await expect(chat.locator('[data-testid="chat-error"]')).toHaveCount(0)
      await expect(chat.locator('[data-testid="chat-send"]')).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-ASK-REGRESSION: a customer is asked which visit to book, answers wrongly then rightly, and the agent books it',
    { tag: ['@regression', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, signIn, request, ai }) => {
      // GIVEN: The booking agent, its chat page and a nightly automation running it
      await startServerWithSchema({
        ...bookingApp(),
        automations: [
          {
            name: 'nightly-booking',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'bookingAgent',
                type: 'ai',
                operator: 'agent',
                props: { agent: 'booking-agent', task: 'Confirm the visits booked for tomorrow.' },
              },
              respondWithStepOutput('{{steps.bookingAgent}}'),
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      let elicitationId = ''

      await test.step('APP-AI-CHAT-ASK-001: the turn pauses on an elicit event', async () => {
        await ai.seedToolCallResponse(
          'book a visit',
          [{ name: 'ask_user', arguments: VISIT_QUESTION }],
          { once: true }
        )
        const events = parseChatStream(
          await (
            await request.post('/api/ai/chat/stream', {
              data: {
                message: 'I would like to book a visit',
                agent: 'booking-agent',
                sessionId: 'reg_ask',
              },
            })
          ).text()
        )
        elicitationId = String(eventsOfType(events, 'elicit')[0]?.['elicitationId'])
        expect(eventsOfType(events, 'done')[0]).toMatchObject({ stopReason: 'awaiting_input' })
      })

      await test.step('APP-AI-CHAT-ASK-004: a wrong answer is refused and the question stays open', async () => {
        const response = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
          data: { action: 'accept', content: { service: 'Roof repair', date: '2026-11-04' } },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('APP-AI-CHAT-ASK-006: another user cannot answer', async () => {
        await createAuthenticatedUser({
          email: 'bob@test.example',
          password: 'Pass123!',
          name: 'Bob',
        })
        const response = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
          data: { action: 'decline' },
        })
        expect(response.status()).toBe(404)
      })

      await test.step('APP-AI-CHAT-ASK-002: the owner answers and the turn resumes', async () => {
        await signIn({ email: 'alice@test.example', password: 'Pass123!' })
        await ai.seedStreamResponse('Design workshop', ['Booked: design workshop on 2026-11-04.'])
        const resumed = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
          data: { action: 'accept', content: { service: 'Design workshop', date: '2026-11-04' } },
        })
        expect(streamedText(parseChatStream(await resumed.text()))).toBe(
          'Booked: design workshop on 2026-11-04.'
        )
      })

      await test.step('APP-AI-CHAT-ASK-003: a skipped question reaches the model as declined', async () => {
        await ai.seedToolCallResponse(
          'another visit',
          [{ name: 'ask_user', arguments: VISIT_QUESTION }],
          { once: true }
        )
        await ai.seedStreamResponse('decline', ['Call us when you are ready.'])
        const paused = parseChatStream(
          await (
            await request.post('/api/ai/chat/stream', {
              data: {
                message: 'Book another visit',
                agent: 'booking-agent',
                sessionId: 'reg_ask_3',
              },
            })
          ).text()
        )
        const id = String(eventsOfType(paused, 'elicit')[0]?.['elicitationId'])
        await request.post(`/api/ai/chat/elicitations/${id}`, { data: { action: 'decline' } })
        expect(toolMessages((await ai.getChatRequests()).at(-1))).toContain('"action":"decline"')
      })

      await test.step('APP-AI-CHAT-ASK-005: a nested question never reaches the customer', async () => {
        await ai.seedToolCallResponse(
          'site address',
          [
            {
              name: 'ask_user',
              arguments: {
                message: 'Where is the site?',
                requestedSchema: {
                  type: 'object',
                  properties: { address: { type: 'object', properties: {} } },
                },
              },
            },
          ],
          { once: true }
        )
        const events = parseChatStream(
          await (
            await request.post('/api/ai/chat/stream', {
              data: {
                message: 'Here is the site address',
                agent: 'booking-agent',
                sessionId: 'reg_ask_4',
              },
            })
          ).text()
        )
        expect(eventsOfType(events, 'elicit')).toHaveLength(0)
      })

      await test.step('APP-AI-CHAT-ASK-008: the window renders the question as an agent-mode questionnaire', async () => {
        await ai.seedToolCallResponse(
          'workshop visit',
          [{ name: 'ask_user', arguments: VISIT_QUESTION }],
          { once: true }
        )
        const chat = await openBookingChat(page)
        await chat.locator('[data-testid="chat-input"]').fill('I want a workshop visit')
        await chat.locator('[data-testid="chat-input"]').press('Enter')
        const question = chat.locator('[data-testid="chat-elicitation"]')
        await expect(question).toHaveAttribute('data-mode', 'agent')
        await expect(question.locator('legend')).toHaveText('Service')
      })

      await test.step('APP-AI-CHAT-ASK-009: Decline sends a declined answer and the agent carries on', async () => {
        await ai.seedStreamResponse('decline', ['No problem.'])
        const chat = page.locator('[data-component="ai-chat"]')
        await chat
          .locator('[data-testid="chat-elicitation"]')
          .getByRole('button', { name: 'Decline' })
          .click()
        await expect(chat.locator('[data-testid="chat-elicitation-answered"]').last()).toHaveText(
          'Declined'
        )
      })

      await test.step('APP-AI-CHAT-ASK-011: a question answered elsewhere closes in the window', async () => {
        await ai.seedToolCallResponse(
          'second workshop',
          [{ name: 'ask_user', arguments: VISIT_QUESTION }],
          { once: true }
        )
        const chat = page.locator('[data-component="ai-chat"]')
        const paused = page.waitForResponse(
          (incoming) =>
            incoming.request().method() === 'POST' &&
            new URL(incoming.url()).pathname === '/api/ai/chat/stream'
        )
        await chat.locator('[data-testid="chat-input"]').fill('Book a second workshop visit')
        await chat.locator('[data-testid="chat-input"]').press('Enter')
        const question = chat.locator('[data-testid="chat-elicitation"]')
        await expect(question).toBeVisible()
        const id = String(
          eventsOfType(parseChatStream(await (await paused).text()), 'elicit')[0]?.['elicitationId']
        )
        await (
          await request.post(`/api/ai/chat/elicitations/${id}`, {
            data: { action: 'decline' },
          })
        ).text()
        await question.getByRole('button', { name: 'Decline' }).click()
        await expect(chat.locator('[data-testid="chat-elicitation-closed"]')).toHaveText(
          'This question is closed. Ask again if you still need it.'
        )
      })

      await test.step('APP-AI-CHAT-ASK-010: a cancelled question closes without asking the agent again', async () => {
        await ai.seedToolCallResponse(
          'site visit',
          [{ name: 'ask_user', arguments: VISIT_QUESTION }],
          { once: true }
        )
        const paused = parseChatStream(
          await (
            await request.post('/api/ai/chat/stream', {
              data: {
                message: 'Plan a site visit',
                agent: 'booking-agent',
                sessionId: 'reg_ask_10',
              },
            })
          ).text()
        )
        const id = String(eventsOfType(paused, 'elicit')[0]?.['elicitationId'])
        await ai.clearRequests()
        const cancelled = await request.post(`/api/ai/chat/elicitations/${id}`, {
          data: { action: 'cancel' },
        })
        expect(cancelled.ok()).toBe(true)
        expect(await ai.getChatRequests()).toHaveLength(0)
        const history = (await (await request.get('/api/ai/conversations/reg_ask_10')).json()) as {
          messages: { elicitation?: { state?: string } }[]
        }
        expect(
          history.messages.find((m) => m.elicitation !== undefined)?.elicitation
        ).toMatchObject({ state: 'cancelled' })
      })

      await test.step('APP-AI-CHAT-ASK-007: an automation-run agent is not offered ask_user', async () => {
        await ai.clearRequests()
        await ai.seedResponse('Confirm the visits', 'All visits confirmed.', { once: true })
        await request.post('/api/automations/nightly-booking/webhook', { data: {} })
        const offered = (
          ((await ai.getChatRequests())[0]?.tools ?? []) as { function?: { name?: string } }[]
        ).map((tool) => tool.function?.name)
        expect(offered).not.toContain('ask_user')
      })
    }
  )
})
