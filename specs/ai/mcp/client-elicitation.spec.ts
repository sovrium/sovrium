/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { eventsOfType, parseChatStream, streamedText } from '@/specs/fixtures/ai-stream-events'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  COMPANY_DISAMBIGUATION_TOOL,
  startFakeMcpServer,
  type FakeMcpServer,
  type FakeMcpTool,
} from '@/specs/fixtures/mcp-fake-server'
import type { AppEncoded } from '@/domain/models/app'
import type { AiTestHelper, AiTestRequest } from '@/specs/fixtures/ai'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for MCP Client Elicitation (A Server's Question Reaches the Person Chatting)
 *
 * Source: docs/user-stories/as-developer/ai/mcp/client-elicitation.md
 *
 * ── What these tests observe ──────────────────────────────────────────────
 *
 * The external server is `startFakeMcpServer`, a real Streamable HTTP MCP
 * server. Its `find_company_by_name` tool does not answer its `tools/call` at
 * once: it opens an SSE stream, sends an `elicitation/create` request (form
 * mode) on it, and waits for the client to POST the answer back before it
 * sends the tool's result. The server RECORDS each question and the answer it
 * got, so every assertion about what was relayed is made on what the server
 * received — never on what a Sovrium route claims it sent.
 *
 * ── The contract these tests pin ─────────────────────────────────────────────
 *
 * - A server's question pauses the chat turn exactly like `ask_user`: an
 *   `elicit` event (naming the server), then `done` with `awaiting_input`.
 * - The person answers on the same route, `POST /api/ai/chat/elicitations/:id`;
 *   the answer goes to the server as the MCP result (`accept` + content,
 *   `decline`, `cancel`), the tool call completes, and the turn resumes.
 * - The time the person takes is not bounded by `MCP_CLIENT_TIMEOUT`.
 * - A form that is not flat, or larger than `ask_user` allows, never reaches
 *   the person: the server gets JSON-RPC error -32602 and the turn goes on.
 * - Where nobody can answer a form, the server gets `cancel` at once.
 * - The client declares the `elicitation` capability (form mode only) where a
 *   signed-in person can answer, and not in an app without auth.
 */

/** The name the model is given for an external tool. */
const modelToolName = (server: string, tool: string): string => `${server}__${tool}`

/** The `tool`-role messages of one provider request, joined. */
const toolMessages = (request: AiTestRequest | undefined): string =>
  (request?.messages ?? [])
    .filter((m) => m.role === 'tool')
    .map((m) => m.content)
    .join('\n')

/** The registry's question, as `COMPANY_DISAMBIGUATION_TOOL` asks it for “Atelier Lumen”. */
const REGISTRY_QUESTION = COMPANY_DISAMBIGUATION_TOOL.elicit?.({ name: 'Atelier Lumen' })

/** The model's call to the registry tool, for the name the person asked about. */
const FIND_LUMEN = {
  name: modelToolName('registry', 'find_company_by_name'),
  arguments: { name: 'Atelier Lumen' },
}

/**
 * A research agent that may reach the registry, and a chat page for it — with
 * the window's conversation switcher when a test reopens an earlier conversation.
 */
const researchApp = (chat: { readonly conversations?: boolean } = {}): AppEncoded => ({
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  agents: [
    {
      name: 'research-agent',
      role: 'member',
      systemPrompt: 'You research French companies using the public registry.',
      mcp: { servers: ['registry'] },
    },
  ],
  pages: [
    {
      name: 'research',
      path: '/research',
      components: [{ type: 'ai-chat', agent: 'research-agent', ...chat }],
    },
  ],
})

/**
 * The environment every test boots with: the registry declared, and a short
 * request timeout, so a client that waits on the open stream without relaying
 * the question gives up quickly rather than hanging the test.
 */
const registryEnv = (registry: FakeMcpServer, timeoutMs = 2000) => ({
  MCP_CLIENT_SERVERS: `registry=${registry.url}`,
  MCP_CLIENT_TIMEOUT: String(timeoutMs),
})

/**
 * Ask the research agent about “Atelier Lumen” on the streamed chat; the model
 * calls the registry tool once. Returns the stream's events and the id of the
 * question it paused on (empty when it did not pause).
 */
const askAboutLumen = async (
  request: APIRequestContext,
  ai: Pick<AiTestHelper, 'seedToolCallResponse'>,
  sessionId: string
) => {
  await ai.seedToolCallResponse('Atelier Lumen', [FIND_LUMEN], { once: true })
  const response = await request.post('/api/ai/chat/stream', {
    data: { message: 'Who is Atelier Lumen?', agent: 'research-agent', sessionId },
  })
  const events = parseChatStream(await response.text())
  const elicitationId = String(eventsOfType(events, 'elicit')[0]?.['elicitationId'] ?? '')
  return { events, elicitationId }
}

/** The last event of a stream that carries data, i.e. before the `[DONE]` sentinel. */
const lastTypedEvent = (events: ReturnType<typeof parseChatStream>) =>
  events.filter((entry) => typeof entry.data !== 'string').at(-1)

/** Stop every fake server a test started, whatever the test's outcome. */
const closeAll = async (servers: readonly FakeMcpServer[]): Promise<void> => {
  await Promise.all(servers.map((server) => server.close()))
}

/** A registry tool asking for a site address as a NESTED object — not a flat form. */
const NESTED_FORM_TOOL: FakeMcpTool = {
  ...COMPANY_DISAMBIGUATION_TOOL,
  name: 'find_company_by_address',
  description: 'Find the companies registered at a postal address.',
  elicit: () => ({
    message: 'Which address should I search?',
    requestedSchema: {
      type: 'object',
      properties: {
        address: {
          type: 'object',
          title: 'Address',
          properties: { street: { type: 'string' }, city: { type: 'string' } },
        },
      },
      required: ['address'],
    },
  }),
}

/** A registry tool asking for thirteen SIREN numbers in one form — over the twelve-field limit. */
const OVERSIZED_FORM_TOOL: FakeMcpTool = {
  ...COMPANY_DISAMBIGUATION_TOOL,
  name: 'compare_companies',
  description: 'Compare the registry records of several companies side by side.',
  elicit: () => ({
    message: 'Which companies should I compare?',
    requestedSchema: {
      type: 'object',
      properties: Object.fromEntries(
        Array.from({ length: 13 }, (_, index) => [
          `siren${index + 1}`,
          { type: 'string', title: `Company ${index + 1}` },
        ])
      ),
    },
  }),
}

/** Opens the research page and waits for its chat to mount. */
const openResearchChat = async (page: Page) => {
  await page.goto('/research')
  await waitForIslandReady(page, '[data-island="ai-chat"]')
  return page.locator('[data-component="ai-chat"]')
}

test.describe("US-AI-MCP-CLIENT-ELICITATION: A Server's Question Reaches the Person Chatting", () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    "APP-AI-MCP-ELICIT-001: A server's question during a tool call reaches the person chatting as the same elicit event as ask_user, naming the server, and the turn waits",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A registry whose name lookup asks which of three companies is meant
      const registry = await startFakeMcpServer({ tools: [COMPANY_DISAMBIGUATION_TOOL] })
      try {
        await startServerWithSchema(researchApp(), { env: registryEnv(registry) })
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })

        // WHEN: A person asks the research agent about a company name three companies share
        const { events, elicitationId } = await askAboutLumen(request, ai, 'elicit001')

        // THEN: The registry asked its question during the call
        expect(registry.toolCalls()).toEqual([
          { name: 'find_company_by_name', arguments: { name: 'Atelier Lumen' } },
        ])
        expect(registry.elicitations()).toHaveLength(1)

        // AND: The person received it as an elicit event — the server's own words and form…
        const [elicit] = eventsOfType(events, 'elicit')
        expect(elicit).toMatchObject({
          message: 'Three companies are registered as “Atelier Lumen”. Which one do you mean?',
          requestedSchema: REGISTRY_QUESTION?.requestedSchema,
          server: 'registry',
        })
        expect(elicitationId).not.toBe('')

        // …and the stream ended waiting for her answer, as an ask_user question does
        expect(lastTypedEvent(events)).toMatchObject({
          event: 'done',
          data: { stopReason: 'awaiting_input' },
        })
        expect(await ai.getChatRequests()).toHaveLength(1)

        // AND: The server is still waiting — nothing was answered on her behalf
        expect(registry.elicitations()[0]?.answer).toBeUndefined()
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-ELICIT-002: Accept, decline and cancel are relayed back to the server as the MCP elicitation result',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: The registry question, asked in three separate conversations
      const registry = await startFakeMcpServer({ tools: [COMPANY_DISAMBIGUATION_TOOL] })
      try {
        await startServerWithSchema(researchApp(), { env: registryEnv(registry) })
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedStreamResponse('Registry record 852379142', ['Atelier Lumen SAS, Lyon.'])
        await ai.seedStreamResponse('declined to choose', ['Understood, I will not look it up.'])
        await ai.seedStreamResponse('cancelled the question', ['Ask me again when you like.'])

        // WHEN: The person picks a company and asks for its filings
        const accepted = await askAboutLumen(request, ai, 'elicit002a')
        expect(accepted.elicitationId, 'the registry question paused the turn').not.toBe('')
        const acceptReply = await request.post(
          `/api/ai/chat/elicitations/${accepted.elicitationId}`,
          {
            data: { action: 'accept', content: { siren: '852379142', includeFilings: true } },
          }
        )

        // THEN: The server received the answer as an accept result carrying her content
        expect(acceptReply.status()).toBe(200)
        expect(registry.elicitations()[0]?.answer).toEqual({
          result: { action: 'accept', content: { siren: '852379142', includeFilings: true } },
        })

        // WHEN: In a second conversation, she declines the question
        const declined = await askAboutLumen(request, ai, 'elicit002b')
        await request.post(`/api/ai/chat/elicitations/${declined.elicitationId}`, {
          data: { action: 'decline' },
        })

        // THEN: The server received a decline, with no content
        expect(registry.elicitations()[1]?.answer).toEqual({ result: { action: 'decline' } })

        // WHEN: In a third conversation, she dismisses it
        const cancelled = await askAboutLumen(request, ai, 'elicit002c')
        await request.post(`/api/ai/chat/elicitations/${cancelled.elicitationId}`, {
          data: { action: 'cancel' },
        })

        // THEN: The server received a cancel, with no content
        expect(registry.elicitations()[2]?.answer).toEqual({ result: { action: 'cancel' } })
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    "APP-AI-MCP-ELICIT-003: Once answered, the tool call completes with the server's result and the turn continues, however long the person took",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: The registry question, with requests to the server bounded at 1.5 s
      const registry = await startFakeMcpServer({ tools: [COMPANY_DISAMBIGUATION_TOOL] })
      try {
        await startServerWithSchema(researchApp(), { env: registryEnv(registry, 1500) })
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedStreamResponse('Registry record 852379142', [
          'Atelier Lumen SAS (852379142) is a 14-person design studio in Lyon,',
          ' founded in 2019.',
        ])
        const { elicitationId } = await askAboutLumen(request, ai, 'elicit003')
        expect(elicitationId, 'the registry question paused the turn').not.toBe('')

        // WHEN: The person takes longer than that bound to answer
        await new Promise((resolve) => setTimeout(resolve, 2500))
        const resumed = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
          data: { action: 'accept', content: { siren: '852379142' } },
        })

        // THEN: The tool call was sent once and completed with the server's result…
        expect(resumed.status()).toBe(200)
        expect(registry.toolCalls()).toHaveLength(1)
        const requests = await ai.getChatRequests()
        expect(requests).toHaveLength(2)
        const result = toolMessages(requests[1])
        expect(result).toContain(
          'Registry record 852379142: Atelier Lumen SAS, Lyon, founded 2019, 14 employees.'
        )
        expect(result).not.toMatch(/timed out/i)

        // …and the resumed turn streamed the agent's reply from it
        const events = parseChatStream(await resumed.text())
        expect(streamedText(events)).toBe(
          'Atelier Lumen SAS (852379142) is a 14-person design studio in Lyon, founded in 2019.'
        )
        expect(eventsOfType(events, 'done')[0]).toMatchObject({ stopReason: 'end' })
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-ELICIT-004: A server form that is not flat, or has more than twelve fields, never reaches the person; the server gets an invalid-params error and the turn goes on',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A registry with two tools whose questions the person cannot be shown
      const registry = await startFakeMcpServer({
        tools: [NESTED_FORM_TOOL, OVERSIZED_FORM_TOOL],
      })
      try {
        await startServerWithSchema(researchApp(), { env: registryEnv(registry) })
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedToolCallResponse(
          'rue de la Grenouille Savante',
          [
            {
              name: modelToolName('registry', 'find_company_by_address'),
              arguments: { name: '12 rue de la Grenouille Savante, Lyon' },
            },
          ],
          { once: true }
        )
        await ai.seedToolCallResponse(
          'compare',
          [
            {
              name: modelToolName('registry', 'compare_companies'),
              arguments: { name: 'Atelier Lumen' },
            },
          ],
          { once: true }
        )
        await ai.seedStreamResponse('could not be asked', [
          'The registry needed details I could not ask you for here. Could you give me the SIREN?',
        ])

        // WHEN: The model calls the tool that asks for a nested address
        const nested = parseChatStream(
          await (
            await request.post('/api/ai/chat/stream', {
              data: {
                message: 'Which companies are at 12 rue de la Grenouille Savante, Lyon?',
                agent: 'research-agent',
                sessionId: 'elicit004a',
              },
            })
          ).text()
        )

        // THEN: No question reached the person, and the server got an invalid-params error
        expect(eventsOfType(nested, 'elicit')).toHaveLength(0)
        expect(registry.elicitations()[0]?.answer).toMatchObject({ error: { code: -32_602 } })

        // AND: The tool call completed and the turn went on to a reply
        expect(streamedText(nested)).toBe(
          'The registry needed details I could not ask you for here. Could you give me the SIREN?'
        )
        expect(eventsOfType(nested, 'done')[0]).toMatchObject({ stopReason: 'end' })

        // WHEN: The model calls the tool that asks thirteen questions at once
        const oversized = parseChatStream(
          await (
            await request.post('/api/ai/chat/stream', {
              data: {
                message: 'Please compare Atelier Lumen with its competitors.',
                agent: 'research-agent',
                sessionId: 'elicit004b',
              },
            })
          ).text()
        )

        // THEN: The same refusal, and the same continuation
        expect(eventsOfType(oversized, 'elicit')).toHaveLength(0)
        expect(registry.elicitations()[1]?.answer).toMatchObject({ error: { code: -32_602 } })
        expect(eventsOfType(oversized, 'done')[0]).toMatchObject({ stopReason: 'end' })
        expect(toolMessages((await ai.getChatRequests()).at(-1))).toContain(
          'The question could not be asked (error -32602)'
        )
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    "APP-AI-MCP-ELICIT-005: Where nobody can answer a form — an automation's agent step, a buffered chat — the server's question is cancelled at once and the run continues",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: The research agent, also run by a webhook automation with nobody to ask.
      // The registry would wait 20 s for an answer, and requests to it are bounded at 2 s:
      // only an immediate cancel produces a cancel answer.
      const registry = await startFakeMcpServer({
        tools: [COMPANY_DISAMBIGUATION_TOOL],
        elicitTimeoutMs: 20_000,
      })
      try {
        await startServerWithSchema(
          {
            ...researchApp(),
            automations: [
              {
                name: 'nightly-research',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'researchAgent',
                    type: 'ai',
                    operator: 'agent',
                    props: {
                      agent: 'research-agent',
                      task: 'Identify Atelier Lumen in the registry.',
                    },
                  },
                  respondWithStepOutput('{{steps.researchAgent}}'),
                ],
              },
            ],
          },
          { env: registryEnv(registry) }
        )
        await createAuthenticatedAdmin()
        await ai.seedResponse(
          'cancelled the question',
          'Three companies share the name Atelier Lumen; none was chosen.'
        )

        // WHEN: The automation runs the agent, whose model calls the registry tool
        await ai.seedToolCallResponse('Atelier Lumen', [FIND_LUMEN], { once: true })
        const run = await request.post('/api/automations/nightly-research/webhook', { data: {} })

        // THEN: The server's question was cancelled, not left waiting
        expect(registry.elicitations()[0]?.answer).toEqual({ result: { action: 'cancel' } })

        // AND: The run went on to the agent's answer
        expect(run.status()).toBe(200)
        expect(JSON.stringify(await run.json())).toContain(
          'Three companies share the name Atelier Lumen; none was chosen.'
        )

        // WHEN: A person asks the same agent on the buffered chat, which can draw no form
        await ai.seedToolCallResponse('Atelier Lumen', [FIND_LUMEN], { once: true })
        const buffered = await request.post('/api/agents/research-agent/chat', {
          data: { message: 'Who is Atelier Lumen?', sessionId: 'elicit005' },
        })

        // THEN: That question was cancelled too, and the reply came from the cancelled call
        expect(registry.elicitations()[1]?.answer).toEqual({ result: { action: 'cancel' } })
        expect(buffered.status()).toBe(200)
        expect((await buffered.json()).reply).toBe(
          'Three companies share the name Atelier Lumen; none was chosen.'
        )
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-ELICIT-006: The client declares the elicitation capability, in form mode only, where a signed-in person can answer, and not in an app without auth',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Two registries, one for an app with auth and one for an app without
      const withAuth = await startFakeMcpServer({ tools: [COMPANY_DISAMBIGUATION_TOOL] })
      const withoutAuth = await startFakeMcpServer({ tools: [COMPANY_DISAMBIGUATION_TOOL] })
      try {
        // WHEN: The app with auth boots and opens its session with the registry
        await startServerWithSchema(researchApp(), { env: registryEnv(withAuth) })
        await expect.poll(() => withAuth.methods(), { timeout: 10_000 }).toContain('tools/list')

        // THEN: Its handshake declares elicitation, and not the URL mode it cannot relay
        const declared = withAuth.clientCapabilities()?.['elicitation']
        expect(declared).toEqual(expect.any(Object))
        expect(declared).not.toHaveProperty('url')

        // WHEN: An app without auth — where no answer could be checked against anyone — boots
        // (An app without auth may declare no agent — the boot refuses one — so it is
        // the bare app; the registry is still declared in its environment.)
        const noAuthApp: AppEncoded = { name: researchApp().name }
        await startServerWithSchema(noAuthApp, { env: registryEnv(withoutAuth) })
        await expect.poll(() => withoutAuth.methods(), { timeout: 10_000 }).toContain('tools/list')

        // THEN: Its handshake declares no elicitation, so the server must not ask
        expect(withoutAuth.clientCapabilities()).toBeDefined()
        expect(withoutAuth.clientCapabilities()).not.toHaveProperty('elicitation')
      } finally {
        await closeAll([withAuth, withoutAuth])
      }
    }
  )

  test(
    "APP-AI-MCP-ELICIT-007: In the chat window, a server's question renders inside the agent's turn as the agent-mode questionnaire naming the server, and the answer sent there reaches the server",
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A person on the research page, and a registry that asks before it answers
      const registry = await startFakeMcpServer({ tools: [COMPANY_DISAMBIGUATION_TOOL] })
      try {
        await startServerWithSchema(researchApp(), { env: registryEnv(registry) })
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedToolCallResponse('Atelier Lumen', [FIND_LUMEN], { once: true })
        await ai.seedStreamResponse('Registry record 852379142', [
          'Atelier Lumen SAS (852379142) is a 14-person design studio in Lyon.',
        ])
        const chat = await openResearchChat(page)

        // WHEN: She asks about a name three companies share
        await chat.locator('[data-testid="chat-input"]').fill('Who is Atelier Lumen?')
        await chat.locator('[data-testid="chat-input"]').press('Enter')

        // THEN: The agent's turn holds the server's question as an agent-mode questionnaire
        const turn = chat
          .locator(
            '[data-testid="chat-messages"] [data-slot="message"][data-message-role="assistant"]'
          )
          .last()
        const question = turn.locator('[data-testid="chat-elicitation"]')
        await expect(question).toHaveAttribute('data-slot', 'questionnaire')
        await expect(question).toHaveAttribute('data-mode', 'agent')
        await expect(question.locator('[data-slot="questionnaire-message"]')).toHaveText(
          'Three companies are registered as “Atelier Lumen”. Which one do you mean?'
        )

        // AND: It says which server is asking
        await expect(question).toContainText('registry')

        // AND: The first screen offers the three companies
        await expect(question.locator('legend')).toHaveText('Company')
        await expect(question.getByRole('radio')).toHaveCount(3)

        // WHEN: She picks one and skips the optional filings question
        const sent = page.waitForRequest(
          (outgoing) =>
            outgoing.method() === 'POST' &&
            /^\/api\/ai\/chat\/elicitations\/[^/]+$/.test(new URL(outgoing.url()).pathname)
        )
        await question.getByRole('radio', { name: '852379142' }).click()
        await expect(question.locator('legend')).toHaveText('Include the latest filings?')
        await question.getByRole('button', { name: 'Skip' }).click()

        // THEN: Her answer went out once, and the server received exactly it
        expect(JSON.parse((await sent).postData() ?? '{}')).toEqual({
          action: 'accept',
          content: { siren: '852379142' },
        })
        await expect
          .poll(() => registry.elicitations()[0]?.answer, { timeout: 10_000 })
          .toEqual({ result: { action: 'accept', content: { siren: '852379142' } } })

        // AND: The questionnaire gave way to her answer, and the agent's reply landed
        await expect(question).toHaveCount(0)
        await expect(turn.locator('[data-testid="chat-elicitation-answered"]')).toHaveText(
          'Answered: 852379142'
        )
        await expect(
          chat.locator('[data-message-role="assistant"] [data-slot="bubble-content"]').last()
        ).toHaveText('Atelier Lumen SAS (852379142) is a 14-person design studio in Lyon.')
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    "APP-AI-MCP-ELICIT-008: A server's question the person set aside by sending a new message still says which server asked it once the conversation is reopened after a reload",
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A person on the research page, whose chat lists her conversations,
      // and a registry that asks before it answers
      const registry = await startFakeMcpServer({ tools: [COMPANY_DISAMBIGUATION_TOOL] })
      try {
        await startServerWithSchema(researchApp({ conversations: true }), {
          env: registryEnv(registry),
        })
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedToolCallResponse('Atelier Lumen', [FIND_LUMEN], { once: true })
        await ai.seedStreamResponse('SIREN', ['A SIREN number is nine digits long.'])
        const chat = await openResearchChat(page)
        const input = chat.locator('[data-testid="chat-input"]')
        await input.fill('Who is Atelier Lumen?')
        await input.press('Enter')
        await expect(chat.locator('[data-testid="chat-elicitation"]')).toBeVisible()

        // WHEN: She sends another message instead of answering the registry's question
        await input.fill('What does a SIREN number look like?')
        await input.press('Enter')
        await expect(
          chat.locator('[data-message-role="assistant"] [data-slot="bubble-content"]').last()
        ).toHaveText('A SIREN number is nine digits long.')

        // THEN: The question is closed off with the line naming the server that asked it
        const askedBy =
          'Asked by registry · Three companies are registered as “Atelier Lumen”. Which one do you mean?'
        await expect(chat.locator('[data-testid="chat-elicitation-cancelled"]')).toHaveText(askedBy)

        // WHEN: She reloads the page and reopens that conversation
        await page.reload()
        await waitForIslandReady(page, '[data-island="ai-chat"]')
        await chat.locator('[data-testid="chat-conversations-trigger"]').click()
        await page
          .getByRole('navigation', { name: 'Conversations' })
          .getByRole('link', { name: 'Who is Atelier Lumen?' })
          .click()

        // THEN: The closed question still names the registry, word for word
        await expect(chat.locator('[data-testid="chat-elicitation-cancelled"]')).toHaveText(askedBy)
        await expect(chat.locator('[data-testid="chat-elicitation"]')).toHaveCount(0)
      } finally {
        await closeAll([registry])
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ELICIT-REGRESSION: the registry asks which Atelier Lumen is meant, the person answers in chat, and nobody is asked where nobody can answer',
    { tag: ['@regression', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A registry with a question the person can answer and two she cannot be
      // shown, the research agent with its chat page, and an automation running it
      const registry = await startFakeMcpServer({
        tools: [COMPANY_DISAMBIGUATION_TOOL, NESTED_FORM_TOOL, OVERSIZED_FORM_TOOL],
        elicitTimeoutMs: 20_000,
      })
      const noAuthRegistry = await startFakeMcpServer({ tools: [COMPANY_DISAMBIGUATION_TOOL] })
      try {
        await startServerWithSchema(
          {
            ...researchApp({ conversations: true }),
            automations: [
              {
                name: 'nightly-research',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'researchAgent',
                    type: 'ai',
                    operator: 'agent',
                    props: {
                      agent: 'research-agent',
                      task: 'Identify Atelier Lumen in the registry.',
                    },
                  },
                  respondWithStepOutput('{{steps.researchAgent}}'),
                ],
              },
            ],
          },
          { env: registryEnv(registry, 1500) }
        )
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedStreamResponse('Registry record 852379142', [
          'Atelier Lumen SAS (852379142) is a 14-person design studio in Lyon.',
        ])
        await ai.seedStreamResponse('declined to choose', ['Understood, I will not look it up.'])
        await ai.seedResponse(
          'cancelled the question',
          'Three companies share the name Atelier Lumen; none was chosen.'
        )
        await ai.seedStreamResponse('could not be asked', [
          'The registry needed details I could not ask you for here. Could you give me the SIREN?',
        ])
        let elicitationId = ''

        await test.step('APP-AI-MCP-ELICIT-006: the handshake declares elicitation, form mode only', async () => {
          await expect.poll(() => registry.methods(), { timeout: 10_000 }).toContain('tools/list')
          const declared = registry.clientCapabilities()?.['elicitation']
          expect(declared).toEqual(expect.any(Object))
          expect(declared).not.toHaveProperty('url')
        })

        await test.step("APP-AI-MCP-ELICIT-001: the server's question pauses the turn as an elicit event", async () => {
          const asked = await askAboutLumen(request, ai, 'elicitreg1')
          elicitationId = asked.elicitationId
          expect(eventsOfType(asked.events, 'elicit')[0]).toMatchObject({
            message: 'Three companies are registered as “Atelier Lumen”. Which one do you mean?',
            requestedSchema: REGISTRY_QUESTION?.requestedSchema,
            server: 'registry',
          })
          expect(lastTypedEvent(asked.events)).toMatchObject({
            event: 'done',
            data: { stopReason: 'awaiting_input' },
          })
          expect(registry.elicitations().at(-1)?.answer).toBeUndefined()
        })

        await test.step('APP-AI-MCP-ELICIT-003: a late answer completes the call and the turn continues', async () => {
          await new Promise((resolve) => setTimeout(resolve, 2500))
          const resumed = await request.post(`/api/ai/chat/elicitations/${elicitationId}`, {
            data: { action: 'accept', content: { siren: '852379142', includeFilings: true } },
          })
          expect(resumed.status()).toBe(200)
          const result = toolMessages((await ai.getChatRequests()).at(-1))
          expect(result).toContain('Registry record 852379142: Atelier Lumen SAS, Lyon')
          expect(result).not.toMatch(/timed out/i)
          const events = parseChatStream(await resumed.text())
          expect(streamedText(events)).toBe(
            'Atelier Lumen SAS (852379142) is a 14-person design studio in Lyon.'
          )
          expect(eventsOfType(events, 'done')[0]).toMatchObject({ stopReason: 'end' })
        })

        await test.step('APP-AI-MCP-ELICIT-002: accept, decline and cancel reach the server as MCP results', async () => {
          expect(registry.elicitations().at(-1)?.answer).toEqual({
            result: { action: 'accept', content: { siren: '852379142', includeFilings: true } },
          })
          const declined = await askAboutLumen(request, ai, 'elicitreg2')
          await request.post(`/api/ai/chat/elicitations/${declined.elicitationId}`, {
            data: { action: 'decline' },
          })
          expect(registry.elicitations().at(-1)?.answer).toEqual({ result: { action: 'decline' } })
          const cancelled = await askAboutLumen(request, ai, 'elicitreg3')
          await request.post(`/api/ai/chat/elicitations/${cancelled.elicitationId}`, {
            data: { action: 'cancel' },
          })
          expect(registry.elicitations().at(-1)?.answer).toEqual({ result: { action: 'cancel' } })
        })

        await test.step('APP-AI-MCP-ELICIT-004: a nested or oversized form never reaches the person', async () => {
          await ai.seedToolCallResponse(
            'rue de la Grenouille Savante',
            [
              {
                name: modelToolName('registry', 'find_company_by_address'),
                arguments: { name: '12 rue de la Grenouille Savante, Lyon' },
              },
            ],
            { once: true }
          )
          const nested = parseChatStream(
            await (
              await request.post('/api/ai/chat/stream', {
                data: {
                  message: 'Which companies are at 12 rue de la Grenouille Savante, Lyon?',
                  agent: 'research-agent',
                  sessionId: 'elicitreg4',
                },
              })
            ).text()
          )
          expect(eventsOfType(nested, 'elicit')).toHaveLength(0)
          expect(registry.elicitations().at(-1)?.answer).toMatchObject({ error: { code: -32_602 } })
          expect(eventsOfType(nested, 'done')[0]).toMatchObject({ stopReason: 'end' })

          await ai.seedToolCallResponse(
            'compare',
            [
              {
                name: modelToolName('registry', 'compare_companies'),
                arguments: { name: 'Atelier Lumen' },
              },
            ],
            { once: true }
          )
          const oversized = parseChatStream(
            await (
              await request.post('/api/ai/chat/stream', {
                data: {
                  message: 'Please compare Atelier Lumen with its competitors.',
                  agent: 'research-agent',
                  sessionId: 'elicitreg5',
                },
              })
            ).text()
          )
          expect(eventsOfType(oversized, 'elicit')).toHaveLength(0)
          expect(registry.elicitations().at(-1)?.answer).toMatchObject({ error: { code: -32_602 } })
          expect(streamedText(oversized)).toBe(
            'The registry needed details I could not ask you for here. Could you give me the SIREN?'
          )
        })

        await test.step('APP-AI-MCP-ELICIT-005: an automation or a buffered chat cancels the question at once', async () => {
          await ai.seedToolCallResponse('Atelier Lumen', [FIND_LUMEN], { once: true })
          const run = await request.post('/api/automations/nightly-research/webhook', {
            data: {},
          })
          expect(registry.elicitations().at(-1)?.answer).toEqual({ result: { action: 'cancel' } })
          expect(run.status()).toBe(200)
          expect(JSON.stringify(await run.json())).toContain(
            'Three companies share the name Atelier Lumen; none was chosen.'
          )
          await ai.seedToolCallResponse('Atelier Lumen', [FIND_LUMEN], { once: true })
          const buffered = await request.post('/api/agents/research-agent/chat', {
            data: { message: 'Who is Atelier Lumen?', sessionId: 'elicitreg6' },
          })
          expect(registry.elicitations().at(-1)?.answer).toEqual({ result: { action: 'cancel' } })
          expect((await buffered.json()).reply).toBe(
            'Three companies share the name Atelier Lumen; none was chosen.'
          )
        })

        await test.step("APP-AI-MCP-ELICIT-007: the chat window shows the server's question and relays the answer", async () => {
          await ai.seedToolCallResponse('Atelier Lumen', [FIND_LUMEN], { once: true })
          const chat = await openResearchChat(page)
          await chat.locator('[data-testid="chat-input"]').fill('Who is Atelier Lumen?')
          await chat.locator('[data-testid="chat-input"]').press('Enter')
          const question = chat.locator('[data-testid="chat-elicitation"]')
          await expect(question).toHaveAttribute('data-mode', 'agent')
          await expect(question).toContainText('registry')
          await question.getByRole('radio', { name: '852379142' }).click()
          await question.getByRole('button', { name: 'Skip' }).click()
          await expect
            .poll(() => registry.elicitations().at(-1)?.answer, { timeout: 10_000 })
            .toEqual({ result: { action: 'accept', content: { siren: '852379142' } } })
          await expect(chat.locator('[data-testid="chat-elicitation-answered"]')).toHaveText(
            'Answered: 852379142'
          )
        })

        await test.step('APP-AI-MCP-ELICIT-008: a question set aside still names its server after a reload', async () => {
          await ai.seedToolCallResponse('Atelier Lumen', [FIND_LUMEN], { once: true })
          await ai.seedStreamResponse('SIREN', ['A SIREN number is nine digits long.'])
          const chat = await openResearchChat(page)
          const input = chat.locator('[data-testid="chat-input"]')
          await input.fill('Look up Atelier Lumen in the registry, please.')
          await input.press('Enter')
          await expect(chat.locator('[data-testid="chat-elicitation"]')).toBeVisible()
          await input.fill('What does a SIREN number look like?')
          await input.press('Enter')
          await expect(
            chat.locator('[data-message-role="assistant"] [data-slot="bubble-content"]').last()
          ).toHaveText('A SIREN number is nine digits long.')
          await page.reload()
          await waitForIslandReady(page, '[data-island="ai-chat"]')
          await chat.locator('[data-testid="chat-conversations-trigger"]').click()
          await page
            .getByRole('navigation', { name: 'Conversations' })
            .getByRole('link', { name: 'Look up Atelier Lumen in the registry, please.' })
            .click()
          await expect(chat.locator('[data-testid="chat-elicitation-cancelled"]')).toHaveText(
            'Asked by registry · Three companies are registered as “Atelier Lumen”. Which one do you mean?'
          )
        })

        await test.step('APP-AI-MCP-ELICIT-006: an app without auth declares no elicitation', async () => {
          const noAuthApp: AppEncoded = { name: researchApp().name }
          await startServerWithSchema(noAuthApp, { env: registryEnv(noAuthRegistry) })
          await expect
            .poll(() => noAuthRegistry.methods(), { timeout: 10_000 })
            .toContain('tools/list')
          expect(noAuthRegistry.clientCapabilities()).not.toHaveProperty('elicitation')
        })
      } finally {
        await closeAll([registry, noAuthRegistry])
      }
    }
  )
})
