/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { eventsOfType, parseChatStream } from '@/specs/fixtures/ai-stream-events'
import { holdPageScripts } from '@/specs/fixtures/before-page-scripts'
import { holdRequests } from '@/specs/fixtures/in-flight'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { startFakeMcpServer, type FakeMcpServer } from '@/specs/fixtures/mcp-fake-server'
import {
  expectTokenBound,
  expectTokenNotBound,
  expectTokenValue,
} from '@/specs/fixtures/token-contract'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `ai-chat` panel composed from the conversation primitives
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-AI-AI-CHAT
 * Reference: shadcn/ui Message, Message Scroller, Marker, Attachment, Input Group
 * Source: src/domain/models/app/pages/components/component-types/ai/ai-chat.ts
 *
 * The chat keeps every behavioural hook the chat specs pin (`chat-messages`,
 * `chat-input`, `chat-send`, `chat-attach`, `chat-loading`, `message-<index>`,
 * `data-message-role`, `form[data-ai-chat-form]`) and draws its parts in the
 * anatomy of the primitives an author can place by hand: the transcript is a
 * `message-scroller`, each turn a `message` around a bubble, the status lines
 * are `marker`s, a picked file is an `attachment`, and the composer is an
 * `input-group`. Positions and colours are measured, never read off a class.
 *
 * Every panel sits in a 480px column, so a reply wraps over several lines and
 * "start" and "end" are measurable as a turn's distance to the transcript's two
 * edges.
 */

const BOOKKEEPER_PROMPT = 'You answer questions about the invoices of Atelier Verdier.'

const QUESTION = 'Is invoice F-2026-041 paid?'
const REPLY = 'Invoice F-2026-041 is still awaiting payment.'
const FOLLOW_UP = 'Who is the client on invoice F-2026-042?'
const FOLLOW_UP_REPLY =
  'Invoice F-2026-042 was issued on 2 September to Menuiserie Dubois for 4,860.00 EUR, covering the two oak staircase workshops. Payment was due on 2 October and has not been received. A first reminder went out on 5 October and a second on 12 October; the accountant of Menuiserie Dubois replied that the transfer is scheduled for the end of the month. If it has not arrived by 31 October, the late-payment penalty of 40 EUR applies under the terms of the quote.'

const INVOICE_PDF = {
  name: 'invoice-F-2026-041.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n% Atelier Verdier, invoice F-2026-041\n%%EOF\n'),
}
const DELIVERY_NOTE_PDF = {
  name: 'delivery-note-0412.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n% Atelier Verdier, delivery note 0412\n%%EOF\n'),
}

const NOT_SENT = 'Not sent to the assistant'
const HISTORY_EN = 'Earlier conversation'
const HISTORY_FR = 'Conversation précédente'

interface ChatOptions {
  readonly chatHeight?: number
  readonly showHistory?: boolean
  readonly allowAttachments?: boolean
  readonly voiceInput?: boolean
}

/** One page carrying an `ai-chat` for the bookkeeper, in a 480px column. */
const chatPage = (name: string, path: string, options: ChatOptions = {}) =>
  ({
    name,
    path,
    meta: { lang: 'en-US', title: 'Assistant', description: 'Ask the bookkeeper about an invoice' },
    components: [
      {
        type: 'container',
        props: { 'data-testid': 'chat-column', style: 'width: 480px' },
        children: [
          {
            type: 'ai-chat',
            agent: 'bookkeeper',
            placeholder: 'Ask about an invoice…',
            ...(options.chatHeight !== undefined ? { chatHeight: options.chatHeight } : {}),
            ...(options.showHistory === true ? { showHistory: true } : {}),
            ...(options.allowAttachments === true ? { allowAttachments: true } : {}),
            ...(options.voiceInput === true ? { voiceInput: { mode: 'draft' } } : {}),
          },
        ],
      },
    ],
  }) as const

/** The invoicing workspace of Atelier Verdier, in English and French. */
const bookkeeperApp = (
  pages: readonly ReturnType<typeof chatPage>[],
  design?: { readonly colors: Readonly<Record<string, string>> }
) =>
  ({
    name: 'atelier-verdier-assistant',
    ...(design !== undefined ? { design } : {}),
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    languages: {
      default: 'en',
      fallback: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
      translations: { en: {}, fr: {} },
    },
    agents: [{ name: 'bookkeeper', role: 'member', systemPrompt: BOOKKEEPER_PROMPT }],
    pages,
  }) as const

const CLAIRE = {
  email: 'claire.martin@atelier-verdier.example',
  password: 'Facture2026!',
  name: 'Claire Martin',
} as const

/** Opens a chat page and waits for the panel to mount. */
const openChat = async (page: Page, path = '/assistant'): Promise<Locator> => {
  await page.goto(path)
  await waitForIslandReady(page, '[data-island="ai-chat"]')
  return page.locator('[data-component="ai-chat"]')
}

/** The chat's POST, as the browser sends it: every turn goes over the chat stream. */
const isChatPost = (url: string, method: string): boolean =>
  method === 'POST' && new URL(url).pathname === '/api/ai/chat/stream'

/** Asks through the composer and waits for the answer to be drawn. */
const expectQuestionAnswered = async (
  page: Page,
  chat: Locator,
  question: string,
  reply: string
): Promise<void> => {
  const answered = page.waitForResponse((incoming) =>
    isChatPost(incoming.url(), incoming.request().method())
  )
  const input = chat.locator('[data-testid="chat-input"]')
  await input.fill(question)
  await input.press('Enter')
  expect((await answered).status()).toBe(200)
  await expect(
    chat.locator('[data-testid="chat-messages"] [data-message-role="assistant"]').last()
  ).toHaveText(reply)
}

/** The transcript is the scroll frame of a `message-scroller`: a log announcing additions. */
const expectMessageScrollerFrame = async (transcript: Locator): Promise<void> => {
  await expect(transcript).toHaveAttribute('data-slot', 'message-scroller')
  await expect(transcript).toHaveAttribute('role', 'log')
  await expect(transcript).toHaveAttribute('aria-relevant', 'additions')
}

/** The composer form holds an input-group: textarea control, buttons in a block-end addon. */
const expectInputGroupComposer = async (chat: Locator): Promise<void> => {
  const form = chat.locator('form[data-ai-chat-form]')
  const group = form.locator('[data-slot="input-group"]')
  await expect(group).toHaveCount(1)
  const input = group.locator('[data-testid="chat-input"]')
  await expect(input).toHaveJSProperty('tagName', 'TEXTAREA')
  await expect(input).toHaveAttribute('data-slot', 'input-group-control')
  await expect(input).toHaveAttribute('name', 'message')
  await expect(chat.getByLabel('Message', { exact: true })).toHaveAttribute(
    'data-testid',
    'chat-input'
  )
  const addon = group.locator('[data-slot="input-group-addon"][data-align="block-end"]')
  await expect(addon).toHaveCount(1)
  for (const testId of ['chat-attach', 'chat-voice', 'chat-send']) {
    await expect(addon.locator(`[data-testid="${testId}"]`)).toHaveAttribute(
      'data-slot',
      'input-group-button'
    )
  }
}

/**
 * The order of the turns and markers in the transcript, read in document order:
 * `message:user`, `message:assistant`, `marker:separator`, …
 */
const readTranscriptSequence = async (transcript: Locator): Promise<readonly string[]> =>
  transcript.evaluate((frame) =>
    Array.from(frame.querySelectorAll('[data-slot="message"], [data-slot="marker"]')).map((node) =>
      node.getAttribute('data-slot') === 'marker'
        ? `marker:${node.getAttribute('data-variant') ?? ''}`
        : `message:${node.getAttribute('data-message-role') ?? ''}`
    )
  )

/** Distance from a turn to the left and to the right edge of the transcript, in pixels. */
const gapsToTranscriptEdges = async (transcript: Locator, turn: Locator) => {
  const frame = await transcript.boundingBox()
  const box = await turn.boundingBox()
  const frameLeft = frame?.x ?? 0
  const frameRight = frameLeft + (frame?.width ?? 0)
  const turnLeft = box?.x ?? 0
  const turnRight = turnLeft + (box?.width ?? 0)
  return { left: turnLeft - frameLeft, right: frameRight - turnRight }
}

/**
 * Every element of the panel, the panel included, whose class or inline style
 * names a `--sv-*` custom property, as `<tag>[data-slot or data-testid]`.
 */
const readLegacyVariableReaders = async (chat: Locator): Promise<readonly string[]> =>
  chat.evaluate((host) =>
    [host, ...Array.from(host.querySelectorAll('*'))]
      .filter(
        (node) =>
          (node.getAttribute('class') ?? '').includes('--sv-') ||
          (node.getAttribute('style') ?? '').includes('--sv-')
      )
      .map(
        (node) =>
          `${node.tagName.toLowerCase()}[${node.getAttribute('data-slot') ?? node.getAttribute('data-testid') ?? node.getAttribute('data-component') ?? ''}]`
      )
  )

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-AI-AI-CHAT: ai-chat', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-001: should draw the transcript as a message-scroller log that scrolls inside the panel, served and mounted alike',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A 320px chat panel, and two questions whose answers together are
      // taller than what the panel leaves the transcript
      await startServerWithSchema(
        bookkeeperApp([chatPage('assistant', '/assistant', { chatHeight: 320 })])
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])
      await ai.seedStreamResponse('F-2026-042', [FOLLOW_UP_REPLY])

      // WHEN: The page arrives and its scripts have not run yet
      const release = await holdPageScripts(page)
      await page.goto('/assistant')

      // THEN: The served transcript is already the message-scroller frame
      await expectMessageScrollerFrame(
        page.locator('[data-component="ai-chat"] [data-testid="chat-messages"]')
      )

      // WHEN: The scripts run and the reader asks two questions
      await release()
      const chat = await openChat(page)
      const transcript = chat.locator('[data-testid="chat-messages"]')
      await expectMessageScrollerFrame(transcript)
      await expectQuestionAnswered(page, chat, QUESTION, REPLY)
      await expectQuestionAnswered(page, chat, FOLLOW_UP, FOLLOW_UP_REPLY)

      // THEN: The transcript scrolls itself …
      await expect(transcript).toHaveCSS('overflow-y', 'auto')
      const geometry = await chat.evaluate((host) => {
        const frame = host.querySelector('[data-testid="chat-messages"]')
        const form = host.querySelector('form[data-ai-chat-form]')
        return {
          panelBottom: host.getBoundingClientRect().bottom,
          frameBottom: frame?.getBoundingClientRect().bottom ?? Number.NaN,
          formBottom: form?.getBoundingClientRect().bottom ?? Number.NaN,
          scrollHeight: frame?.scrollHeight ?? 0,
          clientHeight: frame?.clientHeight ?? 0,
        }
      })

      // CONTROL: the conversation really is taller than the frame, or the two
      // comparisons below would hold for a frame that simply grew
      expect(geometry.scrollHeight).toBeGreaterThan(geometry.clientHeight)

      // … and the frame and the composer stay inside the panel
      expect(geometry.frameBottom).toBeLessThanOrEqual(geometry.panelBottom)
      expect(geometry.formBottom).toBeLessThanOrEqual(geometry.panelBottom)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-002: should draw every turn as a message whose bubble holds exactly the message text',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: The bookkeeper knows the state of invoice F-2026-041
      await startServerWithSchema(bookkeeperApp([chatPage('assistant', '/assistant')]))
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])

      // WHEN: The reader asks about it
      const chat = await openChat(page)
      await expectQuestionAnswered(page, chat, QUESTION, REPLY)
      const transcript = chat.locator('[data-testid="chat-messages"]')

      // THEN: The transcript holds two message turns, keeping their hooks
      await expect(transcript.locator('[data-slot="message"]')).toHaveCount(2)
      const asked = transcript.locator('[data-testid="message-0"]')
      const answered = transcript.locator('[data-testid="message-1"]')
      await expect(asked).toHaveAttribute('data-slot', 'message')
      await expect(asked).toHaveAttribute('data-message-role', 'user')
      await expect(asked).toHaveAttribute('data-align', 'end')
      await expect(answered).toHaveAttribute('data-slot', 'message')
      await expect(answered).toHaveAttribute('data-message-role', 'assistant')
      await expect(answered).toHaveAttribute('data-align', 'start')

      // AND: Each turn reads exactly what was said, held in a bubble
      await expect(asked).toHaveText(QUESTION)
      await expect(answered).toHaveText(REPLY)
      const bubbleText =
        '[data-slot="message-content"] [data-slot="bubble"] > [data-slot="bubble-content"]'
      await expect(asked.locator(bubbleText)).toHaveText(QUESTION)
      await expect(answered.locator(bubbleText)).toHaveText(REPLY)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-003: should set the reader turn at the inline end of the transcript and the assistant turn at the inline start',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A left-to-right chat in a 480px column
      await startServerWithSchema(bookkeeperApp([chatPage('assistant', '/assistant')]))
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])

      // WHEN: The reader asks a question and the assistant answers
      const chat = await openChat(page)
      await expectQuestionAnswered(page, chat, QUESTION, REPLY)
      const transcript = chat.locator('[data-testid="chat-messages"]')

      // THEN: The question hugs the right edge and the answer the left one
      const asked = await gapsToTranscriptEdges(
        transcript,
        transcript.locator('[data-testid="message-0"]')
      )
      const answered = await gapsToTranscriptEdges(
        transcript,
        transcript.locator('[data-testid="message-1"]')
      )
      expect(asked.right).toBeLessThan(asked.left)
      expect(answered.left).toBeLessThan(answered.right)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-004: should paint the reader bubble in the primary role and the assistant bubble in the muted role',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: An app whose author primary is violet
      await startServerWithSchema(
        bookkeeperApp([chatPage('assistant', '/assistant')], { colors: { primary: '#7c3aed' } })
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])

      // WHEN: The reader asks a question and the assistant answers
      const chat = await openChat(page)
      await expectQuestionAnswered(page, chat, QUESTION, REPLY)
      const transcript = chat.locator('[data-testid="chat-messages"]')
      const askedBubble = transcript.locator(
        '[data-testid="message-0"] [data-slot="bubble-content"]'
      )
      const answeredBubble = transcript.locator(
        '[data-testid="message-1"] [data-slot="bubble-content"]'
      )

      // THEN: The question's bubble paints the author primary, its text the primary foreground
      await expectTokenValue(askedBubble, ['--color-primary', '--primary'], '#7c3aed')
      await expectTokenBound(askedBubble, 'background-color', ['--color-primary', '--primary'])
      await expectTokenBound(askedBubble, 'color', [
        '--color-primary-foreground',
        '--primary-foreground',
      ])

      // AND: The answer's bubble paints the muted role, never the primary one
      await expectTokenBound(answeredBubble, 'background-color', ['--color-muted', '--muted'])
      await expectTokenNotBound(answeredBubble, 'background-color', [
        '--color-primary',
        '--primary',
      ])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-005: should show a live marker inside the transcript while the assistant responds, with Send disabled until the reply lands',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A chat whose request to the agent is held open
      await startServerWithSchema(bookkeeperApp([chatPage('assistant', '/assistant')]))
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])
      const chat = await openChat(page)
      const held = await holdRequests(page, '**/api/ai/chat/stream', { method: 'POST' })

      // WHEN: The reader asks a question
      const input = chat.locator('[data-testid="chat-input"]')
      await input.fill(QUESTION)
      await input.press('Enter')

      // THEN: The typing indicator is a live marker inside the transcript
      const transcript = chat.locator('[data-testid="chat-messages"]')
      const indicator = transcript.locator('[data-testid="chat-loading"]')
      await expect(indicator).toBeVisible()
      await expect(indicator).toHaveAttribute('data-slot', 'marker')
      await expect(indicator).toHaveAttribute('role', 'status')
      expect(held.count()).toBe(1)

      // AND: Send cannot be pressed while the reply is arriving
      await expect(chat.locator('[data-testid="chat-send"]')).toBeDisabled()

      // WHEN: The reply lands
      held.release()

      // THEN: The marker leaves and the answer is drawn
      await expect(transcript.locator('[data-testid="message-1"]')).toHaveText(REPLY)
      await expect(indicator).toHaveCount(0)

      // AND: Send comes back as soon as there is something to send
      await input.fill(FOLLOW_UP)
      await expect(chat.locator('[data-testid="chat-send"]')).toBeEnabled()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-006: should close the replayed turns with an Earlier conversation separator marker that new turns follow, the replayed answer rendered as Markdown',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A chat with history, and a reader who asked about F-2026-041 yesterday
      // and was answered in Markdown: a bold status and a two-item list
      await startServerWithSchema(
        bookkeeperApp([chatPage('assistant', '/assistant', { showHistory: true })])
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [
        'Invoice F-2026-041 is **still awaiting payment**:\n\n- 4,860.00 EUR due on 2 October\n- 40 EUR penalty after 31 October',
      ])
      await ai.seedStreamResponse('F-2026-042', [FOLLOW_UP_REPLY])
      const firstVisit = await openChat(page)
      await ask(firstVisit, QUESTION)
      await expect(
        lastAnswer(firstVisit).locator('[data-slot="bubble-content"] strong')
      ).toHaveText('still awaiting payment')

      // WHEN: The reader comes back to the page
      const chat = await openChat(page)
      const transcript = chat.locator('[data-testid="chat-messages"]')
      const replayed = transcript.locator('[data-testid="message-1"] [data-slot="bubble-content"]')
      await expect(replayed).toContainText('Invoice F-2026-041 is')

      // THEN: The replayed answer is rendered Markdown, never the raw ** and - characters
      await expect(replayed.locator('strong')).toHaveText('still awaiting payment')
      await expect(replayed.locator('ul > li')).toHaveText([
        '4,860.00 EUR due on 2 October',
        '40 EUR penalty after 31 October',
      ])
      await expect(replayed).not.toContainText('**')
      await expect(replayed).not.toContainText('- 4,860.00')

      // AND: A separator marker reading "Earlier conversation" closes the replayed turns
      const separator = transcript.locator('[data-slot="marker"][data-variant="separator"]')
      await expect(separator).toHaveCount(1)
      await expect(separator).toHaveText(HISTORY_EN)
      expect(await readTranscriptSequence(transcript)).toEqual([
        'message:user',
        'message:assistant',
        'marker:separator',
      ])

      // WHEN: The reader asks a new question
      await expectQuestionAnswered(page, chat, FOLLOW_UP, FOLLOW_UP_REPLY)

      // THEN: The new turns follow the separator
      expect(await readTranscriptSequence(transcript)).toEqual([
        'message:user',
        'message:assistant',
        'marker:separator',
        'message:user',
        'message:assistant',
      ])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-007: should read the history separator in the page language',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A bilingual chat with history, and a reader who asked in French
      await startServerWithSchema(
        bookkeeperApp([chatPage('assistant', '/assistant', { showHistory: true })])
      )
      await createAuthenticatedUser(CLAIRE)
      const reponse = 'La facture F-2026-041 est en attente de paiement.'
      await ai.seedStreamResponse('F-2026-041', [reponse])
      await expectQuestionAnswered(
        page,
        await openChat(page, '/fr/assistant'),
        'La facture F-2026-041 est-elle payée ?',
        reponse
      )

      // WHEN: The reader comes back to the French page
      const chat = await openChat(page, '/fr/assistant')
      const transcript = chat.locator('[data-testid="chat-messages"]')
      await expect(transcript.locator('[data-testid="message-1"]')).toHaveText(reponse)

      // THEN: The separator reads in French
      await expect(transcript.locator('[data-slot="marker"][data-variant="separator"]')).toHaveText(
        HISTORY_FR
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-008: should draw no history separator when no turn was replayed',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A chat with history and a chat without it, and a reader with no
      // conversation yet
      await startServerWithSchema(
        bookkeeperApp([
          chatPage('assistant', '/assistant', { showHistory: true }),
          chatPage('quick', '/quick'),
        ])
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])

      // WHEN: The reader opens the chat with history for the first time and asks
      const historyRead = page.waitForResponse(
        (incoming) =>
          incoming.request().method() === 'GET' &&
          new URL(incoming.url()).pathname === '/api/ai/conversations'
      )
      const chat = await openChat(page)
      await historyRead
      await expectQuestionAnswered(page, chat, QUESTION, REPLY)

      // THEN: Nothing was replayed, so no separator is drawn
      const separator = '[data-slot="marker"][data-variant="separator"]'
      await expect(chat.locator(`[data-testid="chat-messages"] ${separator}`)).toHaveCount(0)

      // WHEN: The reader, who now has a conversation, opens the chat without history
      const quick = await openChat(page, '/quick')
      const transcript = quick.locator('[data-testid="chat-messages"]')
      await expect(transcript).toBeVisible()

      // THEN: It replays nothing and draws no separator
      await expect(transcript.locator('[data-slot="message"]')).toHaveCount(0)
      await expect(transcript.locator(separator)).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-009: should draw the composer as an input-group whose text area and buttons carry the input-group slots, served and mounted alike',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A chat with attachments and dictation
      await startServerWithSchema(
        bookkeeperApp([
          chatPage('assistant', '/assistant', { allowAttachments: true, voiceInput: true }),
        ]),
        { env: ai.getSpeechEnv() }
      )
      await createAuthenticatedUser(CLAIRE)

      // WHEN: The page arrives and its scripts have not run yet
      const release = await holdPageScripts(page)
      await page.goto('/assistant')

      // THEN: The served composer is already the input-group
      await expectInputGroupComposer(page.locator('[data-component="ai-chat"]'))

      // WHEN: The scripts run
      await release()
      const chat = await openChat(page)

      // THEN: The mounted composer draws the same anatomy
      await expectInputGroupComposer(chat)

      // AND: Send keeps the primary fill and waits for a draft
      const send = chat.locator('[data-testid="chat-send"]')
      await expectTokenBound(send, 'background-color', ['--color-primary', '--primary'])
      await expect(send).toBeDisabled()
      await chat.locator('[data-testid="chat-input"]').fill(QUESTION)
      await expect(send).toBeEnabled()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-010: should send on Enter and insert a new line on Shift+Enter',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A chat, and a reader writing a two-line question
      await startServerWithSchema(bookkeeperApp([chatPage('assistant', '/assistant')]))
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('unpaid', ['Two invoices are unpaid: F-2026-041 and F-2026-042.'])
      const chat = await openChat(page)
      const input = chat.locator('[data-testid="chat-input"]')
      const posts: string[] = []
      page.on('request', (outgoing) => {
        if (isChatPost(outgoing.url(), outgoing.method())) posts.push(outgoing.postData() ?? '')
      })

      // WHEN: The reader types a line, presses Shift+Enter, and types a second line
      await input.click()
      await page.keyboard.type('Please list the unpaid invoices')
      await page.keyboard.press('Shift+Enter')
      await page.keyboard.type('for Menuiserie Dubois.')

      // THEN: The box holds both lines and nothing was sent
      await expect(input).toHaveValue('Please list the unpaid invoices\nfor Menuiserie Dubois.')
      expect(posts).toHaveLength(0)

      // WHEN: The reader presses Enter
      const sent = page.waitForRequest((outgoing) => isChatPost(outgoing.url(), outgoing.method()))
      await page.keyboard.press('Enter')

      // THEN: The two-line message is sent as written
      const body = (await sent).postDataJSON() as { readonly message?: string }
      expect(body.message).toBe('Please list the unpaid invoices\nfor Menuiserie Dubois.')
      await expect(input).toHaveValue('')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-011: should open a file picker from Attach and show each picked file as a removable attachment chip in the composer',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A chat that allows attachments
      await startServerWithSchema(
        bookkeeperApp([chatPage('assistant', '/assistant', { allowAttachments: true })])
      )
      await createAuthenticatedUser(CLAIRE)
      const chat = await openChat(page)
      await expect(chat.locator('[data-testid="chat-attach-input"]')).toHaveAttribute(
        'type',
        'file'
      )

      // WHEN: The reader presses Attach twice, picking the invoice then the delivery note
      for (const file of [INVOICE_PDF, DELIVERY_NOTE_PDF]) {
        const chooser = page.waitForEvent('filechooser')
        await chat.locator('[data-testid="chat-attach"]').click()
        await (await chooser).setFiles(file)
      }

      // THEN: Each file is an attachment chip above the text area, saying where it goes
      const tray = chat.locator(
        'form[data-ai-chat-form] [data-slot="input-group-addon"][data-align="block-start"]'
      )
      const chips = tray.locator('[data-slot="attachment"]')
      await expect(chips).toHaveCount(2)
      await expect(chips.locator('[data-slot="attachment-title"]')).toHaveText([
        INVOICE_PDF.name,
        DELIVERY_NOTE_PDF.name,
      ])
      for (const chip of await chips.all()) {
        await expect(chip).toHaveAttribute('data-state', 'idle')
        await expect(chip.locator('[data-slot="attachment-description"]')).toContainText(NOT_SENT)
      }

      // WHEN: The reader removes the invoice
      await chat.getByRole('button', { name: `Remove ${INVOICE_PDF.name}`, exact: true }).click()

      // THEN: Only the delivery note is left, and nothing was sent
      await expect(chips).toHaveCount(1)
      await expect(chips.locator('[data-slot="attachment-title"]')).toHaveText(
        DELIVERY_NOTE_PDF.name
      )
      await expect(chat.locator('[data-testid="chat-messages"] [data-slot="message"]')).toHaveCount(
        0
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-012: should carry the picked files onto the reader turn as attachment chips while the request sends the text only',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A chat that allows attachments, with the invoice picked
      await startServerWithSchema(
        bookkeeperApp([chatPage('assistant', '/assistant', { allowAttachments: true })])
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])
      const chat = await openChat(page)
      const chooser = page.waitForEvent('filechooser')
      await chat.locator('[data-testid="chat-attach"]').click()
      await (await chooser).setFiles(INVOICE_PDF)

      // WHEN: The reader asks about it
      const sent = page.waitForRequest((outgoing) => isChatPost(outgoing.url(), outgoing.method()))
      await expectQuestionAnswered(page, chat, QUESTION, REPLY)

      // THEN: The request carries the question and nothing of the file
      const body = (await sent).postData() ?? ''
      expect((JSON.parse(body) as { readonly message?: string }).message).toBe(QUESTION)
      expect(body).not.toContain(INVOICE_PDF.name)

      // AND: The chip left the composer …
      await expect(chat.locator('form[data-ai-chat-form] [data-slot="attachment"]')).toHaveCount(0)

      // … and the reader's turn carries it under its bubble, still saying where it went
      const asked = chat.locator('[data-testid="chat-messages"] [data-testid="message-0"]')
      await expect(asked.locator('[data-slot="bubble-content"]')).toHaveText(QUESTION)
      const chip = asked.locator('[data-slot="attachment"]')
      await expect(chip).toHaveCount(1)
      await expect(chip).toHaveAttribute('data-state', 'idle')
      await expect(chip.locator('[data-slot="attachment-title"]')).toHaveText(INVOICE_PDF.name)
      await expect(chip.locator('[data-slot="attachment-description"]')).toContainText(NOT_SENT)
      const bubbleBox = await asked.locator('[data-slot="bubble"]').boundingBox()
      const chipBox = await chip.boundingBox()
      expect(chipBox?.y ?? 0).toBeGreaterThanOrEqual(
        (bubbleBox?.y ?? 0) + (bubbleBox?.height ?? 0) - 1
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-013: should draw no file picker and no attachment chip without allowAttachments',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A chat that does not allow attachments
      await startServerWithSchema(bookkeeperApp([chatPage('assistant', '/assistant')]))
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])

      // WHEN: The reader opens it and asks a question
      const chat = await openChat(page)
      await expectQuestionAnswered(page, chat, QUESTION, REPLY)

      // THEN: The composer is drawn …
      await expect(chat.locator('form[data-ai-chat-form] [data-slot="input-group"]')).toHaveCount(1)

      // … with no Attach button, no file picker and no chip anywhere in the panel
      await expect(chat.locator('[data-testid="chat-attach"]')).toHaveCount(0)
      await expect(chat.locator('[data-testid="chat-attach-input"]')).toHaveCount(0)
      await expect(chat.locator('input[type="file"]')).toHaveCount(0)
      await expect(chat.locator('[data-slot="attachment"]')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-014: should bind no part of the chat to a legacy --sv custom property',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A chat with history and attachments, and a reader who already
      // asked a question, so every part of the panel can be drawn
      await startServerWithSchema(
        bookkeeperApp([
          chatPage('assistant', '/assistant', { showHistory: true, allowAttachments: true }),
        ])
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])
      await ai.seedStreamResponse('F-2026-042', [FOLLOW_UP_REPLY])
      await expectQuestionAnswered(page, await openChat(page), QUESTION, REPLY)

      // WHEN: The reader comes back, attaches the invoice and asks again, and
      // the reply is held so the typing indicator is on screen
      const chat = await openChat(page)
      const transcript = chat.locator('[data-testid="chat-messages"]')
      await expect(
        transcript.locator('[data-slot="marker"][data-variant="separator"]')
      ).toBeVisible()
      const chooser = page.waitForEvent('filechooser')
      await chat.locator('[data-testid="chat-attach"]').click()
      await (await chooser).setFiles(INVOICE_PDF)
      const held = await holdRequests(page, '**/api/ai/chat/stream', { method: 'POST' })
      await chat.locator('[data-testid="chat-input"]').fill(FOLLOW_UP)
      await chat.locator('[data-testid="chat-input"]').press('Enter')

      // CONTROL: the separator, the turns, the chip on the new turn and the
      // typing indicator are all drawn, so the read below covers every part
      await expect(transcript.locator('[data-testid="chat-loading"]')).toBeVisible()
      await expect(
        transcript.locator('[data-slot="message"] [data-slot="attachment"]')
      ).toHaveCount(1)
      await expect(
        transcript.locator('[data-slot="message"][data-message-role="user"]')
      ).toHaveCount(2)

      // THEN: No element of the panel, the panel included, reads a --sv variable
      expect(await readLegacyVariableReaders(chat)).toEqual([])
      held.release()
      await expect(transcript.locator('[data-message-role="assistant"]').last()).toHaveText(
        FOLLOW_UP_REPLY
      )
    }
  )
})

// ============================================================================
// What the agent runtime streams, drawn by the panel
//
// The criteria below draw what the agent runtime streams: the reply as it arrives, Markdown through
// the one sanitizer, a Stop control, tool, reasoning and approval lines, uploads that really reach
// the agent, the sources an answer cites, and the controls to edit or regenerate a turn. They are
// the panel's CONTRACT — which slot, which hook, which state. What the server emits is specified
// beside the agent: `specs/ai/chat/streaming.spec.ts` (events, stop, approvals),
// `attachments.spec.ts`, `message-parts.spec.ts`, `ask-user.spec.ts`, `citations.spec.ts` and
// `conversations.spec.ts`.
//
// Hooks the panel carries here, beside the ones -001 … -014 pin: `chat-stop`,
// `chat-stopped`, `chat-tool` (+ `data-tool-name`, `data-tool-state`),
// `chat-reasoning`, `chat-approve`, `chat-deny`, `chat-sources`,
// `chat-citation`, `chat-edit`, `chat-regenerate`, `chat-branch`, and
// `data-streaming` / `data-stop-reason` on the assistant turn.
// ============================================================================

/** The chat's streaming POST, which every streamed turn goes through. */
const isStreamPost = (url: string, method: string): boolean =>
  method === 'POST' && new URL(url).pathname === '/api/ai/chat/stream'

/** The invoices table the bookkeeper may read and, under approval, write. */
const INVOICES_TABLE = {
  id: 1,
  name: 'invoices',
  fields: [
    { id: 1, name: 'number', type: 'single-line-text' },
    { id: 2, name: 'client', type: 'single-line-text' },
    { id: 3, name: 'status', type: 'single-line-text' },
  ],
} as const

/**
 * The bank's transfer registry, reached over MCP, that takes two seconds to
 * answer: long enough to watch a tool line while its call runs. A read-only
 * tool, so the call runs in the turn, where an agent's `http.request` in a chat
 * would wait for approval.
 */
const startSlowBank = (): Promise<FakeMcpServer> =>
  startFakeMcpServer({
    serverName: 'bank',
    tools: [
      {
        name: 'check_transfer',
        description: 'Read the scheduled transfer of an invoice by its number.',
        inputSchema: {
          type: 'object',
          properties: { invoice: { type: 'string' } },
          required: ['invoice'],
        },
        annotations: { readOnlyHint: true },
        result: (args) => `Transfer for ${String(args['invoice'])}: scheduled on 2026-10-31.`,
        delayMs: 2000,
      },
    ],
  })

/** The bookkeeper reading the bank's slow registry, and the boot env that connects it. */
const slowBankBoot = (bank: FakeMcpServer) =>
  [
    phaseBApp({ agent: { mcp: { servers: ['bank'] } } }),
    { env: { MCP_CLIENT_SERVERS: `bank=${bank.url}` } },
  ] as const

/** The model's call to the slow registry, as the agent is offered it. */
const CHECK_TRANSFER_CALL = [
  { name: 'bank__check_transfer', arguments: { invoice: 'F-2026-042' } },
] as const

interface PhaseBOptions {
  /** Extra agent keys: `tools`, `approval`, `knowledge`. */
  readonly agent?: Readonly<Record<string, unknown>>
  /** Extra `ai-chat` keys, `id` and `attachments` included. */
  readonly chat?: Readonly<Record<string, unknown>>
  readonly buckets?: readonly { readonly name: string }[]
}

/**
 * The bookkeeper's workspace for the streaming criteria. The `id` is what the chat's upload route
 * addresses it by; the props are open here, hence the cast.
 */
const phaseBApp = (options: PhaseBOptions = {}): AppEncoded =>
  ({
    name: 'atelier-verdier-assistant',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [INVOICES_TABLE],
    ...(options.buckets !== undefined ? { buckets: options.buckets } : {}),
    agents: [
      {
        name: 'bookkeeper',
        role: 'member',
        systemPrompt: BOOKKEEPER_PROMPT,
        ...options.agent,
      },
    ],
    pages: [
      {
        name: 'assistant',
        path: '/assistant',
        meta: {
          lang: 'en-US',
          title: 'Assistant',
          description: 'Ask the bookkeeper about an invoice',
        },
        components: [
          {
            type: 'container',
            props: { 'data-testid': 'chat-column', style: 'width: 480px' },
            children: [
              {
                type: 'ai-chat',
                agent: 'bookkeeper',
                placeholder: 'Ask about an invoice…',
                ...options.chat,
              },
            ],
          },
        ],
      },
    ],
  }) as unknown as AppEncoded

/** Types a question and sends it with Enter, without waiting for the reply. */
const ask = async (chat: Locator, question: string): Promise<void> => {
  const input = chat.locator('[data-testid="chat-input"]')
  await input.fill(question)
  await input.press('Enter')
}

/** The text surface of a turn. */
const bubbleOf = (turn: Locator): Locator => turn.locator('[data-slot="bubble-content"]')

/** The assistant's last turn in the transcript. */
const lastAnswer = (chat: Locator): Locator =>
  chat
    .locator('[data-testid="chat-messages"] [data-slot="message"][data-message-role="assistant"]')
    .last()

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-AI-AI-CHAT: ai-chat anatomy and options', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-015: should stream the reply into the assistant bubble as it arrives, over the chat stream',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A bookkeeper whose answer arrives in three parts, 800 ms apart
      await startServerWithSchema(phaseBApp())
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse(
        'F-2026-041',
        ['Invoice F-2026-041', ' is still', ' awaiting payment.'],
        { delayMs: 800 }
      )
      const chat = await openChat(page)
      const sent = page.waitForRequest((outgoing) =>
        isStreamPost(outgoing.url(), outgoing.method())
      )

      // WHEN: The reader asks about the invoice
      await ask(chat, QUESTION)

      // THEN: The question goes to the streaming route, with the message and a session
      const body = JSON.parse((await sent).postData() ?? '{}') as {
        readonly message?: string
        readonly sessionId?: string
      }
      expect(body.message).toBe(QUESTION)
      expect(typeof body.sessionId).toBe('string')

      // AND: The bubble shows the first part while the rest is still coming…
      const answer = lastAnswer(chat)
      const bubble = answer.locator('[data-slot="bubble-content"]')
      await expect(bubble).toHaveText('Invoice F-2026-041')
      await expect(answer).toHaveAttribute('data-streaming', 'true')
      await expect(chat.locator('[data-testid="chat-loading"]')).toHaveCount(0)

      // …and holds the whole answer once the turn is done
      await expect(bubble).toHaveText(REPLY)
      await expect(answer).not.toHaveAttribute('data-streaming', 'true')
      await expect(chat.locator('[data-testid="chat-send"]')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-016: should render Markdown in an assistant reply through the sanitizer, and keep the reader turn as typed',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A reply in Markdown that also carries an image with a handler and a script
      await startServerWithSchema(phaseBApp())
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('unpaid', [
        '**Two invoices** are unpaid:\n\n',
        '- F-2026-041\n- F-2026-042\n\n',
        'See [the ledger](https://atelier-verdier.example/ledger).',
        '<img src="x" onerror="window.__pwned = true"><script>window.__pwned = true</script>',
      ])
      const chat = await openChat(page)

      // WHEN: The reader asks, with Markdown-looking text of their own
      await ask(chat, 'Which invoices are **unpaid**?')

      // THEN: The reply is drawn as Markdown inside the bubble
      const bubble = lastAnswer(chat).locator('[data-slot="bubble-content"]')
      await expect(bubble.locator('strong')).toHaveText('Two invoices')
      await expect(bubble.locator('ul > li')).toHaveText(['F-2026-041', 'F-2026-042'])
      await expect(bubble.getByRole('link', { name: 'the ledger' })).toHaveAttribute(
        'href',
        'https://atelier-verdier.example/ledger'
      )

      // AND: What the sanitizer refuses never reaches the page
      await expect(bubble.locator('script')).toHaveCount(0)
      await expect(bubble.locator('[onerror]')).toHaveCount(0)
      expect(await page.evaluate(() => (window as { __pwned?: boolean }).__pwned)).toBeUndefined()

      // AND: The reader's own turn is text, exactly as typed
      const asked = chat.locator('[data-testid="message-0"] [data-slot="bubble-content"]')
      await expect(asked).toHaveText('Which invoices are **unpaid**?')
      await expect(asked.locator('strong')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-017: should offer Stop in place of Send while a reply streams, keep what arrived before the stop, and put the focus back in the message box',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A long answer, one part every 700 ms
      await startServerWithSchema(phaseBApp())
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse(
        'reminder',
        [
          'Dear Menuiserie Dubois,',
          ' invoice F-2026-042',
          ' for 4,860.00 EUR',
          ' was due on 2 October.',
          ' Please settle it',
          ' by 31 October.',
        ],
        { delayMs: 700 }
      )
      const chat = await openChat(page)

      // WHEN: The reader asks for a reminder and the answer starts
      await ask(chat, 'Draft a reminder for invoice F-2026-042')
      const answer = lastAnswer(chat)
      await expect(answer.locator('[data-slot="bubble-content"]')).toContainText(
        'Dear Menuiserie Dubois,'
      )

      // THEN: Stop sits in the composer where Send was
      const stop = chat.locator('[data-testid="chat-stop"]')
      await expect(stop).toBeVisible()
      await expect(stop).toHaveAttribute('data-slot', 'input-group-button')
      await expect(stop).toHaveAccessibleName('Stop')
      await expect(chat.locator('[data-testid="chat-send"]')).toHaveCount(0)

      // WHEN: The reader presses Stop
      const stopped = page.waitForRequest(
        (outgoing) =>
          outgoing.method() === 'POST' && new URL(outgoing.url()).pathname === '/api/ai/chat/stop'
      )
      await stop.click()

      // THEN: The stop names the turn's session…
      const stopBody = JSON.parse((await stopped).postData() ?? '{}') as {
        readonly sessionId?: string
      }
      expect(typeof stopBody.sessionId).toBe('string')

      // …the answer keeps what had arrived, and a marker says it was stopped
      await expect(answer).toHaveAttribute('data-stop-reason', 'stopped')
      const kept = (await answer.locator('[data-slot="bubble-content"]').textContent()) ?? ''
      expect(kept.startsWith('Dear Menuiserie Dubois,')).toBe(true)
      expect(kept).not.toContain('by 31 October.')
      const marker = answer.locator('[data-testid="chat-stopped"]')
      await expect(marker).toHaveAttribute('data-slot', 'marker')
      await expect(marker).toHaveText('Stopped')

      // AND: Send is back, and the bubble does not grow any further
      await expect(chat.locator('[data-testid="chat-stop"]')).toHaveCount(0)
      await expect(chat.locator('[data-testid="chat-send"]')).toBeVisible()

      // AND: The control the reader pressed is gone, so the focus goes to the message box
      // rather than falling to the page
      await expect(chat.locator('[data-testid="chat-input"]')).toBeFocused()
      await page.waitForTimeout(1500)
      await expect(answer.locator('[data-slot="bubble-content"]')).toHaveText(kept)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-018: should draw a tool the agent calls as a marker line in the answer, done or failed in words, before the reply',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery, ai }) => {
      // GIVEN: A bookkeeper that lists and reads invoices with tools, and two invoices on file
      await startServerWithSchema(
        phaseBApp({
          agent: { tools: { tables: ['invoices'], actions: ['record.list', 'record.read'] } },
        })
      )
      await createAuthenticatedUser(CLAIRE)
      await executeQuery(
        "INSERT INTO invoices (number, client, status) VALUES ('F-2026-041', 'Atelier Lumen', 'unpaid'), ('F-2026-042', 'Menuiserie Dubois', 'unpaid')"
      )
      await ai.seedToolCallResponse(
        'unpaid invoices',
        [{ name: 'record.list', arguments: { table: 'invoices' } }],
        { once: true }
      )
      await ai.seedStreamResponse('F-2026-042', [
        'Two invoices are unpaid:',
        ' F-2026-041 and F-2026-042.',
      ])
      const chat = await openChat(page)

      // WHEN: The reader asks something the agent answers with the tool
      await ask(chat, 'List the unpaid invoices')

      // THEN: The answer opens with a tool line naming the tool, which ends done
      const answer = lastAnswer(chat)
      const tool = answer.locator('[data-testid="chat-tool"]')
      await expect(tool).toHaveCount(1)
      await expect(tool).toHaveAttribute('data-slot', 'trace-line')
      await expect(tool).toHaveAttribute('data-tool-name', 'record.list')
      await expect(tool).toHaveAttribute('data-tool-state', 'done')

      // AND: A done line adds nothing to the tool name
      await expect(tool.locator('[data-slot="trace-title"]')).toHaveText('record.list')
      await expect(tool.locator('[data-slot="trace-description"]')).toHaveCount(0)

      // AND: The reply follows the tool line, and the bubble holds the reply only
      const bubble = answer.locator('[data-slot="bubble-content"]')
      await expect(bubble).toHaveText('Two invoices are unpaid: F-2026-041 and F-2026-042.')
      const toolBox = await tool.boundingBox()
      const bubbleBox = await bubble.boundingBox()
      expect(bubbleBox?.y ?? 0).toBeGreaterThan(toolBox?.y ?? 0)
      await expect(bubble).not.toContainText('record.list')

      // WHEN: The reader asks about an invoice that is not on file, and the read fails
      await ai.clearResponses()
      await ai.seedToolCallResponse(
        'F-2026-099',
        [{ name: 'record.read', arguments: { table: 'invoices', id: '9999' } }],
        { once: true }
      )
      await ai.seedStreamResponse('F-2026-099', ['I could not find invoice F-2026-099.'])
      await ask(chat, 'Who is the client on invoice F-2026-099?')

      // THEN: That tool line ends failed, and says so after the tool name
      const failed = lastAnswer(chat).locator('[data-testid="chat-tool"]')
      await expect(failed).toHaveAttribute('data-tool-state', 'failed')
      await expect(failed.locator('[data-slot="trace-title"]')).toHaveText('record.read')
      await expect(failed.locator('[data-slot="trace-description"]')).toHaveText('Failed')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-019: should draw the model reasoning as a collapsed Reasoning marker outside the bubble',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A reasoning model thinking between <think> tags before it answers
      await startServerWithSchema(phaseBApp())
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('late-payment', [
        '<think>The quote terms set',
        ' a 40 EUR penalty after 30 days.</think>',
        'A late-payment penalty of 40 EUR applies.',
      ])
      const chat = await openChat(page)

      // WHEN: The reader asks
      await ask(chat, 'Is there a late-payment penalty on F-2026-042?')

      // THEN: The reasoning is a line of its own, collapsed, apart from the bubble
      const answer = lastAnswer(chat)
      const reasoning = answer.locator('[data-testid="chat-reasoning"]')
      await expect(reasoning).toHaveAttribute('data-slot', 'trace-line')
      const trigger = reasoning.locator('[data-slot="trace-collapsible-trigger"]')
      await expect(trigger).toHaveText('Reasoning')
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      const bubble = answer.locator('[data-slot="bubble-content"]')
      await expect(bubble).toHaveText('A late-payment penalty of 40 EUR applies.')
      await expect(bubble).not.toContainText('quote terms')

      // WHEN: The reader opens it
      await trigger.click()

      // THEN: It reads the model's reasoning, without the tags
      const content = reasoning.locator('[data-slot="trace-collapsible-content"]')
      await expect(content).toContainText('The quote terms set a 40 EUR penalty after 30 days.')
      await expect(content).not.toContainText('<think>')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-020: should draw a tool call held for approval with Approve and Deny, resume the turn once approved, and put the focus back in the message box',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery, ai }) => {
      // GIVEN: A bookkeeper that may create invoices, each creation held for approval
      await startServerWithSchema(
        phaseBApp({
          agent: {
            tools: { tables: ['invoices'], actions: ['record.create'] },
            approval: { mode: 'selective', required: ['record.create'] },
          },
        })
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedToolCallResponse(
        'Create invoice',
        [
          {
            name: 'record.create',
            arguments: {
              table: 'invoices',
              fields: { number: 'F-2026-043', client: 'Atelier Lumen', status: 'unpaid' },
            },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('F-2026-043', ['Invoice F-2026-043 is created.'])
      const chat = await openChat(page)

      // WHEN: The reader asks for an invoice the agent must create
      await ask(chat, 'Create invoice F-2026-043 for Atelier Lumen')

      // THEN: The tool line waits for a decision, with Approve and Deny, and nothing is written
      const tool = lastAnswer(chat).locator('[data-testid="chat-tool"]')
      await expect(tool).toHaveAttribute('data-tool-state', 'pending-approval')
      await expect(tool).toHaveAttribute('data-tool-name', 'record.create')
      const approve = tool.locator('[data-testid="chat-approve"]')
      await expect(approve).toHaveAccessibleName('Approve')
      await expect(tool.locator('[data-testid="chat-deny"]')).toHaveAccessibleName('Deny')
      expect(
        (await executeQuery("SELECT id FROM invoices WHERE number = 'F-2026-043'")).rows
      ).toHaveLength(0)

      // WHEN: The reader approves it
      const decided = page.waitForRequest(
        (outgoing) =>
          outgoing.method() === 'POST' &&
          /^\/api\/ai\/chat\/approvals\/[^/]+$/.test(new URL(outgoing.url()).pathname)
      )
      await approve.click()

      // THEN: The decision is sent, the line ends done without its buttons, and the reply lands
      expect(JSON.parse((await decided).postData() ?? '{}')).toEqual({ decision: 'approve' })
      await expect(tool).toHaveAttribute('data-tool-state', 'done')
      await expect(tool.locator('[data-testid="chat-approve"]')).toHaveCount(0)
      await expect(tool.locator('[data-slot="trace-title"]')).toHaveText('record.create')
      await expect(tool.locator('[data-slot="trace-description"]')).toHaveCount(0)
      await expect(lastAnswer(chat).locator('[data-slot="bubble-content"]')).toHaveText(
        'Invoice F-2026-043 is created.'
      )

      // AND: The invoice exists, written once
      expect(
        (await executeQuery("SELECT client FROM invoices WHERE number = 'F-2026-043'")).rows
      ).toEqual([{ client: 'Atelier Lumen' }])

      // AND: The button the reader pressed is gone, so the focus is in the message box
      await expect(chat.locator('[data-testid="chat-input"]')).toBeFocused()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-021: should mark a denied tool call as denied in words, write nothing, draw the agent reply that follows, and put the focus back in the message box',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery, ai }) => {
      // GIVEN: The same approval rule, and an agent that answers a refusal
      await startServerWithSchema(
        phaseBApp({
          agent: {
            tools: { tables: ['invoices'], actions: ['record.create'] },
            approval: { mode: 'selective', required: ['record.create'] },
          },
        })
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedToolCallResponse(
        'Create invoice',
        [
          {
            name: 'record.create',
            arguments: {
              table: 'invoices',
              fields: { number: 'F-2026-044', client: 'Menuiserie Dubois', status: 'unpaid' },
            },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('denied', ['Understood, I did not create invoice F-2026-044.'])
      const chat = await openChat(page)
      await ask(chat, 'Create invoice F-2026-044 for Menuiserie Dubois')
      const tool = lastAnswer(chat).locator('[data-testid="chat-tool"]')
      await expect(tool).toHaveAttribute('data-tool-state', 'pending-approval')

      // WHEN: The reader denies it
      const decided = page.waitForRequest(
        (outgoing) =>
          outgoing.method() === 'POST' &&
          /^\/api\/ai\/chat\/approvals\/[^/]+$/.test(new URL(outgoing.url()).pathname)
      )
      await tool.locator('[data-testid="chat-deny"]').click()

      // THEN: The rejection is sent, the line reads denied, and the agent answers it
      expect(JSON.parse((await decided).postData() ?? '{}')).toEqual({ decision: 'reject' })
      await expect(tool).toHaveAttribute('data-tool-state', 'denied')
      await expect(tool.locator('[data-testid="chat-deny"]')).toHaveCount(0)
      await expect(lastAnswer(chat).locator('[data-slot="bubble-content"]')).toHaveText(
        'Understood, I did not create invoice F-2026-044.'
      )

      // AND: The line says it was denied, so it does not read like a write that ran
      await expect(tool.locator('[data-slot="trace-title"]')).toHaveText('record.create')
      await expect(tool.locator('[data-slot="trace-description"]')).toHaveText('Denied')

      // AND: Nothing was written
      expect(
        (await executeQuery("SELECT id FROM invoices WHERE number = 'F-2026-044'")).rows
      ).toHaveLength(0)

      // AND: The button the reader pressed is gone, so the focus is in the message box
      await expect(chat.locator('[data-testid="chat-input"]')).toBeFocused()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-027: should settle a held call the server no longer holds into a closed line, with no failure line and no question sent again',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery, request, ai }) => {
      // GIVEN: An invoice creation held for approval in the window
      await startServerWithSchema(
        phaseBApp({
          agent: {
            tools: { tables: ['invoices'], actions: ['record.create'] },
            approval: { mode: 'selective', required: ['record.create'] },
          },
        })
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedToolCallResponse(
        'Create invoice',
        [
          {
            name: 'record.create',
            arguments: {
              table: 'invoices',
              fields: { number: 'F-2026-045', client: 'Atelier Lumen', status: 'unpaid' },
            },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('F-2026-045', ['Invoice F-2026-045 is created.'])
      const chat = await openChat(page)
      const paused = page.waitForResponse((incoming) =>
        isStreamPost(incoming.url(), incoming.request().method())
      )
      await ask(chat, 'Create invoice F-2026-045 for Atelier Lumen')
      const tool = lastAnswer(chat).locator('[data-testid="chat-tool"]')
      await expect(tool).toHaveAttribute('data-tool-state', 'pending-approval')
      const held = eventsOfType(parseChatStream(await (await paused).text()), 'tool_result')[0]
      const approvalId = String(held?.['approvalId'])
      expect(approvalId.length).toBeGreaterThan(0)

      // AND: The same reader already approved it from another tab, so the server
      // no longer holds the call: a second decision finds nothing
      const elsewhere = await request.post(`/api/ai/chat/approvals/${approvalId}`, {
        data: { decision: 'approve' },
      })
      expect(elsewhere.status()).toBe(200)
      await elsewhere.text()
      const posts: string[] = []
      page.on('request', (outgoing) => {
        const { pathname } = new URL(outgoing.url())
        if (outgoing.method() === 'POST' && pathname.startsWith('/api/')) posts.push(pathname)
      })

      // WHEN: The reader denies it in the window
      const refused = page.waitForResponse(
        (incoming) => new URL(incoming.url()).pathname === `/api/ai/chat/approvals/${approvalId}`
      )
      await tool.locator('[data-testid="chat-deny"]').click()
      expect((await refused).status()).toBe(404)

      // THEN: The line settles closed, says so in words, and offers no decision any more
      await expect(tool).toHaveAttribute('data-tool-state', 'closed')
      await expect(tool.locator('[data-slot="trace-title"]')).toHaveText('record.create')
      await expect(tool.locator('[data-slot="trace-description"]')).toHaveText(
        'No longer waiting for a decision. Ask again if you still need it.'
      )
      await expect(tool.locator('[data-testid="chat-approve"]')).toHaveCount(0)
      await expect(tool.locator('[data-testid="chat-deny"]')).toHaveCount(0)

      // AND: No failure line is drawn, and the only request was the decision: the
      // question was not sent a second time
      await expect(chat.locator('[data-testid="chat-error"]')).toHaveCount(0)
      expect(posts).toEqual([`/api/ai/chat/approvals/${approvalId}`])
      await expect(
        chat.locator('[data-testid="chat-messages"] [data-message-role="user"]')
      ).toHaveCount(1)

      // AND: The approval from the other tab is the one that ran: the invoice exists once
      expect(
        (await executeQuery("SELECT client FROM invoices WHERE number = 'F-2026-045'")).rows
      ).toEqual([{ client: 'Atelier Lumen' }])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-028: should keep a held call decidable when its decision fails on the way, and retry the decision rather than the question',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery, ai }) => {
      // GIVEN: An invoice creation held for approval in the window
      await startServerWithSchema(
        phaseBApp({
          agent: {
            tools: { tables: ['invoices'], actions: ['record.create'] },
            approval: { mode: 'selective', required: ['record.create'] },
          },
        })
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedToolCallResponse(
        'Create invoice',
        [
          {
            name: 'record.create',
            arguments: {
              table: 'invoices',
              fields: { number: 'F-2026-046', client: 'Menuiserie Dubois', status: 'unpaid' },
            },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('F-2026-046', ['Invoice F-2026-046 is created.'])
      const chat = await openChat(page)
      await ask(chat, 'Create invoice F-2026-046 for Menuiserie Dubois')
      const tool = lastAnswer(chat).locator('[data-testid="chat-tool"]')
      await expect(tool).toHaveAttribute('data-tool-state', 'pending-approval')

      // AND: The first decision does not get through: the server is briefly unavailable
      let decisionsRefused = 0
      await page.route(/\/api\/ai\/chat\/approvals\/[^/]+$/, async (route) => {
        if (decisionsRefused > 0) return route.continue()
        decisionsRefused += 1
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Service temporarily unavailable.' }),
        })
      })
      const posts: { readonly path: string; readonly body: unknown }[] = []
      page.on('request', (outgoing) => {
        const { pathname } = new URL(outgoing.url())
        if (outgoing.method() === 'POST' && pathname.startsWith('/api/'))
          posts.push({ path: pathname, body: JSON.parse(outgoing.postData() ?? 'null') })
      })

      // WHEN: The reader approves it
      await tool.locator('[data-testid="chat-approve"]').click()

      // THEN: The failure line shows, and the call is still waiting, its decision still offered
      const banner = chat.locator('[data-testid="chat-error"]')
      await expect(banner.getByText('The assistant is unavailable.', { exact: true })).toBeVisible()
      await expect(tool).toHaveAttribute('data-tool-state', 'pending-approval')
      await expect(tool.locator('[data-testid="chat-approve"]')).toBeEnabled()
      await expect(tool.locator('[data-testid="chat-deny"]')).toBeEnabled()
      expect(
        (await executeQuery("SELECT id FROM invoices WHERE number = 'F-2026-046'")).rows
      ).toHaveLength(0)

      // WHEN: The reader presses Retry
      await banner.getByRole('button', { name: 'Retry', exact: true }).click()

      // THEN: The decision is sent again, to the same call, and the turn resumes
      await expect(tool).toHaveAttribute('data-tool-state', 'done')
      await expect(lastAnswer(chat).locator('[data-slot="bubble-content"]')).toHaveText(
        'Invoice F-2026-046 is created.'
      )
      await expect(banner).toHaveCount(0)
      const decision = posts[0]
      expect(decision?.path).toMatch(/^\/api\/ai\/chat\/approvals\/[^/]+$/)
      expect(posts).toEqual([
        { path: decision?.path, body: { decision: 'approve' } },
        { path: decision?.path, body: { decision: 'approve' } },
      ])

      // AND: The question was asked once, and the invoice written once
      await expect(
        chat.locator('[data-testid="chat-messages"] [data-message-role="user"]')
      ).toHaveCount(1)
      expect(
        (await executeQuery("SELECT client FROM invoices WHERE number = 'F-2026-046'")).rows
      ).toEqual([{ client: 'Menuiserie Dubois' }])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-029: should tell loading, empty and failed apart in the conversation list, name an untitled conversation, and close it on Escape',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A chat that lists the conversations, and a reader who has none yet
      await startServerWithSchema(phaseBApp({ chat: { conversations: true } }))
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])
      const chat = await openChat(page)
      const trigger = chat.locator('[data-testid="chat-conversations-trigger"]')
      const newConversation = chat.locator('[data-testid="chat-new-conversation"]')

      // AND: The first read of the list hangs, then fails; later reads reach the server,
      // and the third one also returns a conversation from a session with no title
      let releaseFirstRead: (() => void) | undefined
      const firstRead = new Promise<void>((resolve) => {
        releaseFirstRead = resolve
      })
      let reads = 0
      await page.route(/\/api\/ai\/conversations(\?.*)?$/, async (route) => {
        reads += 1
        if (reads === 1) {
          await firstRead
          return route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Internal error' }),
          })
        }
        if (reads < 3) return route.continue()
        const real = await route.fetch()
        const body = (await real.json()) as { readonly conversations: readonly unknown[] }
        return route.fulfill({
          response: real,
          json: {
            ...body,
            conversations: [
              ...body.conversations,
              { sessionId: 'visit-2026-09-30-a41c', title: null },
            ],
          },
        })
      })

      // WHEN: The reader opens the list while it is being read
      await trigger.click()

      // THEN: The trigger is busy and the list says it is loading
      await expect(trigger).toHaveAttribute('aria-busy', 'true')
      await expect(chat.getByText('Loading conversations…', { exact: true })).toBeVisible()

      // WHEN: The read fails
      releaseFirstRead?.()

      // THEN: The list says so and offers Retry, which no empty list does
      await expect(
        chat.getByText('Conversations could not be loaded.', { exact: true })
      ).toBeVisible()
      await expect(chat.getByText('No earlier conversations yet.', { exact: true })).toHaveCount(0)
      await expect(trigger).not.toHaveAttribute('aria-busy', 'true')

      // WHEN: The reader presses Retry
      await chat.getByRole('button', { name: 'Retry', exact: true }).click()

      // THEN: The list is read again, and its emptiness is said under New conversation
      await expect(newConversation).toBeVisible()
      await expect(chat.getByText('No earlier conversations yet.', { exact: true })).toBeVisible()
      await expect(
        chat.getByText('Conversations could not be loaded.', { exact: true })
      ).toHaveCount(0)
      expect(reads).toBe(2)

      // WHEN: The reader, inside the list, presses Escape
      await newConversation.focus()
      await page.keyboard.press('Escape')

      // THEN: The list closes and the focus is back on the Conversations button
      await expect(newConversation).toHaveCount(0)
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await expect(trigger).toBeFocused()

      // WHEN: The reader asks a question, then opens the list again
      await ask(chat, QUESTION)
      await expect(lastAnswer(chat).locator('[data-slot="bubble-content"]')).toHaveText(REPLY)
      await trigger.click()

      // THEN: The current conversation is marked, and the one with no title reads
      // "Untitled conversation", never its session id
      const list = page.getByRole('navigation', { name: 'Conversations' })
      const entries = list.locator('[data-testid="chat-conversation"]')
      await expect(entries).toHaveText([QUESTION, 'Untitled conversation'])
      await expect(entries.first()).toHaveAttribute('aria-current', 'page')
      await expect(list).not.toContainText('visit-2026-09-30-a41c')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-030: should write the composer, the panel chrome and the held-call line in the page language, served and mounted alike',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: The bilingual workspace, its chat with attachments, dictation and two
      // suggested questions and no placeholder of its own, and a bookkeeper whose
      // invoice creations wait for approval
      const app: AppEncoded = {
        name: 'atelier-verdier-assistant',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        languages: {
          default: 'en',
          fallback: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: { en: {}, fr: {} },
        },
        tables: [INVOICES_TABLE],
        agents: [
          {
            name: 'bookkeeper',
            role: 'member',
            systemPrompt: BOOKKEEPER_PROMPT,
            tools: { tables: ['invoices'], actions: ['record.create'] },
            approval: { mode: 'selective', required: ['record.create'] },
          },
        ],
        pages: [
          {
            name: 'assistant',
            path: '/assistant',
            meta: { lang: 'en-US', title: 'Assistant', description: 'Ask the bookkeeper' },
            components: [
              {
                type: 'ai-chat',
                agent: 'bookkeeper',
                allowAttachments: true,
                voiceInput: { mode: 'draft' },
                props: {
                  suggestions: ['Quelles factures sont impayées ?', 'Relance Menuiserie Dubois'],
                },
              },
            ],
          },
        ],
      }
      await startServerWithSchema(app, { env: ai.getSpeechEnv() })
      await createAuthenticatedUser(CLAIRE)
      const chat = page.locator('[data-component="ai-chat"]')

      /** The composer and the panel chrome, every word French. */
      const expectFrenchChrome = async (): Promise<void> => {
        await expect(chat.locator('[data-testid="chat-send"]')).toHaveText('Envoyer')
        const attach = chat.locator('[data-testid="chat-attach"]')
        await expect(attach).toHaveText('Joindre')
        await expect(attach).toHaveAccessibleName('Joindre un fichier')
        await expect(chat.locator('[data-testid="chat-voice"]')).toHaveText('Parler')
        const input = chat.locator('[data-testid="chat-input"]')
        await expect(input).toHaveAccessibleName('Message')
        await expect(input).toHaveAttribute('placeholder', 'Posez une question…')
        await expect(chat.getByRole('log')).toHaveAccessibleName('Messages du chat')
        await expect(chat.getByRole('group', { name: 'Questions suggérées' })).toBeVisible()
      }

      // WHEN: A reader opens the English page
      await openChat(page)

      // THEN: The chrome reads English (the control that separates "follows the page
      // language" from "always French")
      await expect(chat.locator('[data-testid="chat-send"]')).toHaveText('Send')
      await expect(chat.locator('[data-testid="chat-input"]')).toHaveAttribute(
        'placeholder',
        'Ask a question…'
      )
      await expect(chat.getByRole('log')).toHaveAccessibleName('Chat messages')
      await expect(chat.getByRole('group', { name: 'Suggested questions' })).toBeVisible()

      // WHEN: The French page arrives and its scripts have not run yet
      const release = await holdPageScripts(page)
      await page.goto('/fr/assistant')

      // THEN: The served chrome is already French
      await expectFrenchChrome()

      // WHEN: The scripts run
      await release()
      await openChat(page, '/fr/assistant')

      // THEN: The mounted chrome is French too
      await expectFrenchChrome()

      // WHEN: The reader holds the voice button
      const voice = chat.locator('[data-testid="chat-voice"]')
      await voice.hover()
      await page.mouse.down()

      // THEN: It says it is listening, in French
      await expect(voice).toHaveAttribute('aria-pressed', 'true')
      await expect(voice).toHaveText('À l’écoute…')
      await page.mouse.up()
      await expect(voice).toHaveAttribute('aria-pressed', 'false')

      // WHEN: The reader asks for a long reminder and it starts streaming
      await ai.seedStreamResponse(
        'relance',
        ['Madame, Monsieur,', ' la facture F-2026-042', ' reste impayée.', ' Merci de la régler.'],
        { delayMs: 700 }
      )
      await ask(chat, 'Rédige une relance pour la facture F-2026-042')
      await expect(lastAnswer(chat).locator('[data-slot="bubble-content"]')).toContainText(
        'Madame, Monsieur,'
      )

      // THEN: Stop reads French
      const stop = chat.locator('[data-testid="chat-stop"]')
      await expect(stop).toHaveAccessibleName('Arrêter')
      await stop.click()
      await expect(chat.locator('[data-testid="chat-send"]')).toHaveText('Envoyer')

      // WHEN: The reader asks for an invoice the agent must create, and the call is held
      await ai.clearResponses()
      await ai.seedToolCallResponse(
        'Crée la facture',
        [
          {
            name: 'record.create',
            arguments: {
              table: 'invoices',
              fields: { number: 'F-2026-047', client: 'Atelier Lumen', status: 'unpaid' },
            },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('F-2026-047', ['Entendu, je ne crée pas la facture F-2026-047.'])
      await ask(chat, 'Crée la facture F-2026-047 pour Atelier Lumen')
      const tool = lastAnswer(chat).locator('[data-testid="chat-tool"]')

      // THEN: The line waits for the reader's approval, addressed as "tu"
      await expect(tool).toHaveAttribute('data-tool-state', 'pending-approval')
      await expect(tool.locator('[data-slot="trace-title"]')).toHaveText('record.create')
      await expect(tool.locator('[data-slot="trace-description"]')).toHaveText(
        'En attente de votre accord'
      )

      // WHEN: The reader refuses it
      await tool.getByRole('button', { name: 'Refuser', exact: true }).click()

      // THEN: The line says it was refused, in French
      await expect(tool).toHaveAttribute('data-tool-state', 'denied')
      await expect(tool.locator('[data-slot="trace-description"]')).toHaveText('Refusé')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-031: should say in words that a tool is running while it runs, then read its name alone once done',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A bookkeeper that checks transfers in the bank's registry, which takes two
      // seconds to answer, long enough for the line to be read while the call runs
      const bank = await startSlowBank()
      try {
        await startServerWithSchema(...slowBankBoot(bank))
        await createAuthenticatedUser(CLAIRE)
        const chat = await openChat(page)

        // WHEN: The reader asks whether a transfer is scheduled, which the agent checks
        // in the bank's slow registry
        await ai.seedToolCallResponse('transfer', CHECK_TRANSFER_CALL, { once: true })
        await ai.seedStreamResponse('scheduled', ['The transfer for F-2026-042 is scheduled.'])
        await ask(chat, 'Is the transfer for F-2026-042 scheduled?')

        // THEN: While the call runs, its line says so after the tool name
        const running = chat.locator(
          '[data-testid="chat-messages"] [data-message-role="assistant"] [data-testid="chat-tool"]'
        )
        await expect(running).toHaveAttribute('data-tool-state', 'running')
        await expect(running.locator('[data-slot="trace-title"]')).toHaveText(
          'bank__check_transfer'
        )
        await expect(running.locator('[data-slot="trace-description"]')).toHaveText('Running…')

        // AND: Once it answers, the line is done and reads the tool name alone
        await expect(running).toHaveAttribute('data-tool-state', 'done')
        await expect(running.locator('[data-slot="trace-title"]')).toHaveText(
          'bank__check_transfer'
        )
        await expect(running.locator('[data-slot="trace-description"]')).toHaveCount(0)
      } finally {
        await bank.close()
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-022: should upload a picked file to the chat bucket, showing it uploading then done, and send it with the question',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A chat whose uploads go to the chat-uploads bucket, and its upload held open
      await startServerWithSchema(
        phaseBApp({
          buckets: [{ name: 'chat-uploads' }],
          chat: {
            id: 'bookkeeper-chat',
            attachments: { bucket: 'chat-uploads', accept: ['text/csv'], maxSizeMb: 1 },
          },
        })
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('price list', ['The price list matches the 2026 rates.'])
      const chat = await openChat(page)
      const held = await holdRequests(page, /\/api\/ai\/chat\/attachments\?chat=bookkeeper-chat$/)
      const rates = {
        name: 'rates-2026.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('service,day_rate_eur\nWorkshop,1200\nSurvey,480\n'),
      }

      // WHEN: The reader picks the price list
      const chooser = page.waitForEvent('filechooser')
      await chat.locator('[data-testid="chat-attach"]').click()
      await (await chooser).setFiles(rates)

      // THEN: The chip is uploading, and Send waits for it
      const chip = chat.locator('form[data-ai-chat-form] [data-slot="attachment"]')
      await expect(chip).toHaveAttribute('data-state', 'uploading')
      await chat
        .locator('[data-testid="chat-input"]')
        .fill('Does this price list match our 2026 rates?')
      await expect(chat.locator('[data-testid="chat-send"]')).toBeDisabled()
      expect(held.count()).toBe(1)

      // WHEN: The upload lands
      held.release()

      // THEN: The chip is done, reads its size, and no longer says it stays behind
      await expect(chip).toHaveAttribute('data-state', 'done')
      await expect(chip.locator('[data-slot="attachment-description"]')).not.toContainText(NOT_SENT)
      await expect(chip).toHaveAttribute('data-attachment-id', /.+/)
      const attachmentId = await chip.evaluate((node) => node.getAttribute('data-attachment-id'))

      // WHEN: The reader sends the question
      const sent = page.waitForRequest((outgoing) =>
        isStreamPost(outgoing.url(), outgoing.method())
      )
      await chat.locator('[data-testid="chat-send"]').click()

      // THEN: The question and the file go together, as parts
      const body = JSON.parse((await sent).postData() ?? '{}') as { readonly parts?: unknown }
      expect(body.parts).toEqual([
        { type: 'text', text: 'Does this price list match our 2026 rates?' },
        { type: 'file', attachmentId },
      ])

      // AND: The reader's turn carries the file as a done chip that opens it
      const turnChip = chat.locator('[data-testid="message-0"] [data-slot="attachment"]')
      await expect(turnChip).toHaveAttribute('data-state', 'done')
      await expect(turnChip.locator('a')).toHaveAttribute(
        'href',
        `/api/ai/chat/attachments/${attachmentId}`
      )
      await expect(lastAnswer(chat).locator('[data-slot="bubble-content"]')).toHaveText(
        'The price list matches the 2026 rates.'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-023: should show a refused upload as an error chip that says why, and send the question without it',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A chat that takes CSV only, and a PNG named like a CSV
      await startServerWithSchema(
        phaseBApp({
          buckets: [{ name: 'chat-uploads' }],
          chat: {
            id: 'bookkeeper-chat',
            attachments: { bucket: 'chat-uploads', accept: ['text/csv'], maxSizeMb: 1 },
          },
        })
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('rates', ['Please send the rates as a CSV file.'])
      const chat = await openChat(page)
      const disguised = {
        name: 'rates-2026.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]),
      }

      // WHEN: The reader picks it
      const refused = page.waitForResponse(
        (incoming) => new URL(incoming.url()).pathname === '/api/ai/chat/attachments'
      )
      const chooser = page.waitForEvent('filechooser')
      await chat.locator('[data-testid="chat-attach"]').click()
      await (await chooser).setFiles(disguised)
      expect((await refused).status()).toBe(415)

      // THEN: The chip is in error and says the type is not accepted
      const chip = chat.locator('form[data-ai-chat-form] [data-slot="attachment"]')
      await expect(chip).toHaveAttribute('data-state', 'error')
      await expect(chip.locator('[data-slot="attachment-description"]')).toHaveText(
        'This file type is not accepted'
      )

      // WHEN: The reader sends a question anyway
      const sent = page.waitForRequest((outgoing) =>
        isStreamPost(outgoing.url(), outgoing.method())
      )
      await ask(chat, 'What are our 2026 rates?')

      // THEN: The question goes alone, and the refused file does not ride on the turn
      const body = (await sent).postData() ?? ''
      expect(body).not.toContain('"type":"file"')
      await expect(chat.locator('[data-testid="message-0"] [data-slot="attachment"]')).toHaveCount(
        0
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-024: should draw the sources an answer cites under its bubble, each number linking to its source',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A bookkeeper answering from its payment terms
      await startServerWithSchema(
        phaseBApp({
          agent: {
            knowledge: {
              documents: [{ path: '/knowledge/payment-terms.md', label: 'Payment terms' }],
            },
          },
        }),
        {
          env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
          knowledgeFiles: [
            {
              path: 'payment-terms.md',
              content: 'Invoices are due 30 days after issue. A 40 EUR penalty applies after that.',
            },
          ],
        }
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedEmbedding('due', [0.9, 0.1, 0.1])
      await ai.seedStreamResponse('due', ['Invoices are due 30 days after issue [1].'])
      const chat = await openChat(page)

      // WHEN: The reader asks a question the terms answer
      await ask(chat, 'When are invoices due?')

      // THEN: The number in the reply is a citation pointing at its source
      const answer = lastAnswer(chat)
      const citation = answer.locator('[data-testid="chat-citation"]')
      await expect(citation).toHaveText('1')
      await expect(answer.locator('[data-slot="bubble-content"]')).toContainText(
        'Invoices are due 30 days after issue'
      )

      // AND: The source is drawn under the bubble as an attachment chip
      const sources = answer.locator('[data-testid="chat-sources"] [data-slot="attachment"]')
      await expect(sources).toHaveCount(1)
      await expect(sources.locator('[data-slot="attachment-title"]')).toHaveText('Payment terms')
      await expect(sources.locator('[data-slot="attachment-description"]')).toContainText(
        'Invoices are due 30 days after issue.'
      )
      const sourceId = await sources.evaluate((node) => node.id)
      await expect(citation).toHaveAttribute('href', `#${sourceId}`)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-025: should let the reader edit a question or regenerate an answer from the turn, and page between the answers, the keyboard focus kept on the control used',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A first answer to a quote question
      await startServerWithSchema(phaseBApp())
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('3 workshop days', ['Three days come to 3,600 EUR.'])
      const chat = await openChat(page)
      await ask(chat, 'Quote for 3 workshop days?')
      await expect(lastAnswer(chat).locator('[data-slot="bubble-content"]')).toHaveText(
        'Three days come to 3,600 EUR.'
      )

      // AND: The model now answers the same question differently, and knows five days
      await ai.clearResponses()
      await ai.seedStreamResponse('3 workshop days', ['Budget 3,600 EUR for three days.'])
      await ai.seedStreamResponse('5 workshop days', ['Five days come to 6,000 EUR.'])

      // WHEN: The reader regenerates the answer from its footer
      const answerFooter = lastAnswer(chat).locator('[data-slot="message-footer"]')
      await answerFooter.locator('[data-testid="chat-regenerate"]').click()

      // THEN: The new answer replaces it, and the pager reads 2 of 2
      await expect(lastAnswer(chat).locator('[data-slot="bubble-content"]')).toHaveText(
        'Budget 3,600 EUR for three days.'
      )
      const pager = lastAnswer(chat).locator('[data-testid="chat-branch"]')
      await expect(pager).toContainText('2 / 2')

      // AND: The focus stays on the new answer's Regenerate, not on the page
      await expect(lastAnswer(chat).locator('[data-testid="chat-regenerate"]')).toBeFocused()

      // WHEN: The reader pages back
      await pager.getByRole('button', { name: 'Previous answer' }).click()

      // THEN: The first answer is shown again
      await expect(lastAnswer(chat).locator('[data-slot="bubble-content"]')).toHaveText(
        'Three days come to 3,600 EUR.'
      )
      await expect(pager).toContainText('1 / 2')

      // AND: Previous answer has nowhere further to go, so the focus moves to the
      // pager's other button rather than falling to the page
      await expect(pager.getByRole('button', { name: 'Previous answer' })).toBeDisabled()
      await expect(pager.getByRole('button', { name: 'Next answer' })).toBeFocused()

      // WHEN: The reader pages forward from the keyboard
      await page.keyboard.press('Enter')

      // THEN: The second answer is back; Next answer has nowhere further to go in turn,
      // so the focus moves to Previous answer
      await expect(lastAnswer(chat).locator('[data-slot="bubble-content"]')).toHaveText(
        'Budget 3,600 EUR for three days.'
      )
      await expect(pager.getByRole('button', { name: 'Previous answer' })).toBeFocused()

      // WHEN: The reader opens Edit on the question
      const question = chat.locator('[data-testid="message-0"]')
      const edit = question.locator('[data-slot="message-footer"] [data-testid="chat-edit"]')
      await edit.click()

      // THEN: The editor takes the place of the question's bubble, and has the focus
      const editor = question.getByRole('textbox', { name: 'Edit message' })
      await expect(editor).toBeFocused()
      await expect(editor).toHaveValue('Quote for 3 workshop days?')
      await expect(question.locator('[data-slot="bubble-content"]')).toHaveCount(0)

      // WHEN: The reader presses Escape
      await page.keyboard.press('Escape')

      // THEN: The edit is cancelled: the bubble is back and the focus returns to Edit
      await expect(editor).toHaveCount(0)
      await expect(question.locator('[data-slot="bubble-content"]')).toHaveText(
        'Quote for 3 workshop days?'
      )
      await expect(edit).toBeFocused()

      // WHEN: The reader edits the question to five days
      await edit.click()
      await editor.fill('Quote for 5 workshop days?')
      await question.getByRole('button', { name: 'Save and send' }).click()

      // THEN: The edited question and its answer are the turn now
      await expect(question.locator('[data-slot="bubble-content"]')).toHaveText(
        'Quote for 5 workshop days?'
      )
      await expect(lastAnswer(chat).locator('[data-slot="bubble-content"]')).toHaveText(
        'Five days come to 6,000 EUR.'
      )
      await expect(question.locator('[data-testid="chat-branch"]')).toContainText('2 / 2')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-026: should link only the cited numbers of the answer text, leaving a link whose title carries a number whole',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A bookkeeper answering from its payment terms, whose answer cites them
      // and also links to the terms page with a title that carries the same number
      await startServerWithSchema(
        phaseBApp({
          agent: {
            knowledge: {
              documents: [{ path: '/knowledge/payment-terms.md', label: 'Payment terms' }],
            },
          },
        }),
        {
          env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
          knowledgeFiles: [
            {
              path: 'payment-terms.md',
              content: 'Invoices are due 30 days after issue. A 40 EUR penalty applies after that.',
            },
          ],
        }
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedEmbedding('due', [0.9, 0.1, 0.1])
      await ai.seedStreamResponse('due', [
        'Invoices are due 30 days after issue [1]. ',
        'See the [payment terms](https://example.com/terms "Clause [1], late payment") for the penalty.',
      ])
      const chat = await openChat(page)

      // WHEN: The reader asks a question the terms answer
      await ask(chat, 'When are invoices due?')

      // THEN: The link to the terms page is intact, title, new tab and rel included
      const answer = lastAnswer(chat)
      const terms = answer.getByRole('link', { name: 'payment terms' })
      await expect(terms).toHaveAttribute('href', 'https://example.com/terms')
      await expect(terms).toHaveAttribute('title', 'Clause [1], late payment')
      await expect(terms).toHaveAttribute('target', '_blank')
      await expect(terms).toHaveAttribute('rel', 'noopener noreferrer')

      // AND: Only the number in the text is a citation, and the text reads as written
      await expect(answer.locator('[data-testid="chat-citation"]')).toHaveCount(1)
      await expect(answer.locator('[data-testid="chat-citation"]')).toHaveText('1')
      await expect(answer.locator('[data-slot="bubble-content"]')).toHaveText(
        'Invoices are due 30 days after issue 1. See the payment terms for the penalty.'
      )
    }
  )
})

// ============================================================================
// The parts of an answer on Trace (-032 … -039)
//
// Trace is internal anatomy: the tool lines, the reasoning and the held call are drawn as
// `trace-line`s, the `chat-*` hooks kept beside the slots. A tool line opens onto the `input` and
// `output` previews of the stream (APP-AI-CHAT-TOOL-028) in small Code Blocks, and shows only what
// the reader may read herself (DEC-640).
// ============================================================================

/** The Trace line of the last answer's only tool call. */
const toolLineOf = (chat: Locator): Locator => lastAnswer(chat).locator('[data-testid="chat-tool"]')

/** Opens a Trace line's collapsible and returns its content. */
const openTraceLine = async (line: Locator): Promise<Locator> => {
  const trigger = line.locator('[data-slot="trace-collapsible-trigger"]')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const content = line.locator('[data-slot="trace-collapsible-content"]')
  await expect(content).toBeVisible()
  return content
}

/** The Code Block of a tool card titled `title` (Input or Output). */
const codeBlockTitled = (card: Locator, title: string): Locator =>
  card.locator('[data-slot="code-block"]').filter({
    has: card.page().locator('[data-slot="code-block-title"]', { hasText: title }),
  })

/** The animation a Trace title runs, as the browser computed it. */
const titleAnimation = (line: Locator): Promise<string> =>
  line.locator('[data-slot="trace-title"]').evaluate((node) => getComputedStyle(node).animationName)

/** Thirty unpaid invoices whose clients have long trading names: more than a preview holds. */
const LONG_LEDGER = `INSERT INTO invoices (number, client, status) SELECT 'F-2026-' || lpad(g::text, 3, '0'), 'Société coopérative de menuiserie et d''ébénisterie du quartier ' || g, 'unpaid' FROM generate_series(1, 30) AS g`

/** A three-line query an answer hands the reader, as the model writes it inside its fence. */
const UNPAID_QUERY = "SELECT number, client\nFROM invoices\nWHERE status = 'unpaid';"

/** A two-line TypeScript helper, enough tokens for a highlighter to colour. */
const DUE_DATE_HELPER =
  'export const dueDate = (issued: Date): Date =>\n  new Date(issued.getTime() + 30 * 86_400_000)'

/** Stored salary of the colleague on file: odd and searchable, so its absence means something. */
const CARD_SALARY = '68431'

/**
 * A staff desk whose assistant has an admin role and lists the staff: the
 * salary is for admins, and Claire, a member, chats with it.
 */
const staffDeskApp = (): AppEncoded =>
  ({
    name: 'atelier-verdier-staff',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'employees',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'salary', type: 'number' },
        ],
        permissions: {
          read: ['member', 'admin'],
          fields: [{ field: 'salary', read: ['admin'] }],
        },
      },
    ],
    agents: [
      {
        name: 'staff-assistant',
        role: 'admin',
        systemPrompt: 'You keep the staff directory of Atelier Verdier.',
        tools: { tables: ['employees'], actions: ['record.list'] },
      },
    ],
    pages: [
      {
        name: 'staff',
        path: '/assistant',
        meta: { lang: 'en-US', title: 'Staff assistant', description: 'Ask about the staff' },
        components: [{ type: 'ai-chat', agent: 'staff-assistant' }],
      },
    ],
  }) as unknown as AppEncoded

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-AI-AI-CHAT: ai-chat, the trace of an answer', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-032: should draw a tool line as a Trace line whose title names the tool and whose description says its state, with no status once done and the error status once failed',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery, ai }) => {
      // GIVEN: A bookkeeper that lists and reads invoices with tools, and one invoice on file
      await startServerWithSchema(
        phaseBApp({
          agent: { tools: { tables: ['invoices'], actions: ['record.list', 'record.read'] } },
        })
      )
      await createAuthenticatedUser(CLAIRE)
      await executeQuery(
        "INSERT INTO invoices (number, client, status) VALUES ('F-2026-041', 'Atelier Lumen', 'unpaid')"
      )
      await ai.seedToolCallResponse(
        'unpaid invoices',
        [{ name: 'record.list', arguments: { table: 'invoices' } }],
        { once: true }
      )
      await ai.seedStreamResponse('F-2026-041', ['One invoice is unpaid: F-2026-041.'])
      const chat = await openChat(page)

      // WHEN: The reader asks something the agent answers with a tool
      await ask(chat, 'List the unpaid invoices')

      // THEN: The tool is a Trace line inside the answer's trace, before the bubble, its
      // `chat-tool` hooks kept
      const tool = toolLineOf(chat)
      await expect(tool).toHaveAttribute('data-slot', 'trace-line')
      await expect(tool).toHaveAttribute('data-tool-name', 'record.list')
      await expect(tool).toHaveAttribute('data-tool-state', 'done')
      await expect(lastAnswer(chat).locator('[data-slot="trace"]')).toContainText('record.list')
      await expect(tool.locator('[data-slot="trace-icon"]')).toHaveCount(1)

      // AND: Its title names the tool; done, it has no description and no status
      await expect(tool.locator('[data-slot="trace-title"]')).toHaveText('record.list')
      await expect(tool.locator('[data-slot="trace-description"]')).toHaveCount(0)
      await expect(tool).not.toHaveAttribute('data-status', /.+/)
      await expect(lastAnswer(chat).locator('[data-slot="bubble-content"]')).toHaveText(
        'One invoice is unpaid: F-2026-041.'
      )

      // WHEN: The reader asks about an invoice that is not on file, and the read fails
      await ai.clearResponses()
      await ai.seedToolCallResponse(
        'F-2026-099',
        [{ name: 'record.read', arguments: { table: 'invoices', id: '9999' } }],
        { once: true }
      )
      await ai.seedStreamResponse('F-2026-099', ['I could not find invoice F-2026-099.'])
      await ask(chat, 'Who is the client on invoice F-2026-099?')

      // THEN: That line carries the error status, and its description says it failed
      const failed = toolLineOf(chat)
      await expect(failed).toHaveAttribute('data-tool-state', 'failed')
      await expect(failed).toHaveAttribute('data-status', 'error')
      await expect(failed.locator('[data-slot="trace-title"]')).toHaveText('record.read')
      await expect(failed.locator('[data-slot="trace-description"]')).toHaveText('Failed')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-033: should give a running tool line the running status and a shimmering title, which stops once the tool has answered',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A bookkeeper that checks transfers in the bank's registry, which takes
      // two seconds to answer, long enough to watch the line while the call runs
      const bank = await startSlowBank()
      try {
        await startServerWithSchema(...slowBankBoot(bank))
        await createAuthenticatedUser(CLAIRE)
        const chat = await openChat(page)
        await ai.seedToolCallResponse('transfer', CHECK_TRANSFER_CALL, { once: true })
        await ai.seedStreamResponse('scheduled', ['The transfer for F-2026-042 is scheduled.'])

        // WHEN: The reader asks whether the transfer is scheduled
        await ask(chat, 'Is the transfer for F-2026-042 scheduled?')

        // THEN: While the call runs, the line is running, says so, and its title shimmers
        const line = chat.locator(
          '[data-testid="chat-messages"] [data-message-role="assistant"] [data-testid="chat-tool"]'
        )
        await expect(line).toHaveAttribute('data-status', 'running')
        await expect(line.locator('[data-slot="trace-description"]')).toHaveText('Running…')
        expect(await titleAnimation(line)).not.toBe('none')

        // AND: Once the bank answers, the status, the words and the shimmer are gone
        await expect(line).toHaveAttribute('data-tool-state', 'done')
        await expect(line).not.toHaveAttribute('data-status', /.+/)
        await expect(line.locator('[data-slot="trace-description"]')).toHaveCount(0)
        expect(await titleAnimation(line)).toBe('none')
      } finally {
        await bank.close()
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-034: should draw the reasoning as a collapsed Trace line titled Reasoning, whose trigger opens it onto the reasoning',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A reasoning model thinking between <think> tags before it answers
      await startServerWithSchema(phaseBApp())
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('late-payment', [
        '<think>The quote terms set',
        ' a 40 EUR penalty after 30 days.</think>',
        'A late-payment penalty of 40 EUR applies.',
      ])
      const chat = await openChat(page)

      // WHEN: The reader asks
      await ask(chat, 'Is there a late-payment penalty on F-2026-042?')

      // THEN: The reasoning is a Trace line titled Reasoning, closed, apart from the bubble
      const answer = lastAnswer(chat)
      const reasoning = answer.locator('[data-testid="chat-reasoning"]')
      await expect(reasoning).toHaveAttribute('data-slot', 'trace-line')
      await expect(reasoning.locator('[data-slot="trace-title"]')).toHaveText('Reasoning')
      await expect(reasoning.locator('[data-slot="trace-collapsible-content"]')).toBeHidden()
      const bubble = answer.locator('[data-slot="bubble-content"]')
      await expect(bubble).toHaveText('A late-payment penalty of 40 EUR applies.')
      await expect(bubble).not.toContainText('quote terms')

      // WHEN: The reader opens it from its trigger
      const content = await openTraceLine(reasoning)

      // THEN: It reads the model's reasoning, without the tags
      await expect(content).toContainText('The quote terms set a 40 EUR penalty after 30 days.')
      await expect(content).not.toContainText('<think>')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-035: should draw a held call as a Trace line in the pending status with Approve and Deny inside it, which loses the status once approved',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A bookkeeper whose every invoice creation waits for approval
      await startServerWithSchema(
        phaseBApp({
          agent: {
            tools: { tables: ['invoices'], actions: ['record.create'] },
            approval: { mode: 'selective', required: ['record.create'] },
          },
        })
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedToolCallResponse(
        'Create invoice',
        [
          {
            name: 'record.create',
            arguments: {
              table: 'invoices',
              fields: { number: 'F-2026-043', client: 'Atelier Lumen', status: 'unpaid' },
            },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('F-2026-043', ['Invoice F-2026-043 is created.'])
      const chat = await openChat(page)

      // WHEN: The reader asks for an invoice the agent must create
      await ask(chat, 'Create invoice F-2026-043 for Atelier Lumen')

      // THEN: The line is pending, says it waits for her, and holds the decision
      const line = toolLineOf(chat)
      await expect(line).toHaveAttribute('data-slot', 'trace-line')
      await expect(line).toHaveAttribute('data-status', 'pending')
      await expect(line.locator('[data-slot="trace-title"]')).toHaveText('record.create')
      await expect(line.locator('[data-slot="trace-description"]')).toHaveText(
        'Waiting for your approval'
      )
      await expect(line.locator('[data-testid="chat-approve"]')).toHaveAccessibleName('Approve')
      await expect(line.locator('[data-testid="chat-deny"]')).toHaveAccessibleName('Deny')

      // WHEN: She approves it
      await line.locator('[data-testid="chat-approve"]').click()

      // THEN: The line settles with no status and no buttons, and the reply lands
      await expect(line).toHaveAttribute('data-tool-state', 'done')
      await expect(line).not.toHaveAttribute('data-status', /.+/)
      await expect(line.locator('[data-testid="chat-approve"]')).toHaveCount(0)
      await expect(lastAnswer(chat).locator('[data-slot="bubble-content"]')).toHaveText(
        'Invoice F-2026-043 is created.'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-036: should open a tool line onto its input and its output in small code blocks, a cut output saying so in its footer',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery, ai }) => {
      // GIVEN: Thirty unpaid invoices, more than a tool card's preview holds
      await startServerWithSchema(
        phaseBApp({ agent: { tools: { tables: ['invoices'], actions: ['record.list'] } } })
      )
      await createAuthenticatedUser(CLAIRE)
      await executeQuery(LONG_LEDGER)
      await ai.seedToolCallResponse(
        'unpaid invoices',
        [{ name: 'record.list', arguments: { table: 'invoices', limit: 50 } }],
        { once: true }
      )
      await ai.seedStreamResponse('thirty', ['Thirty invoices are unpaid.'])
      const chat = await openChat(page)

      // WHEN: The reader asks, and the agent lists them with a tool
      await ask(chat, 'List the unpaid invoices, all thirty')
      const tool = toolLineOf(chat)
      await expect(tool).toHaveAttribute('data-tool-state', 'done')

      // THEN: The card is closed: no code block shows until the reader opens it
      // (mounted-and-hidden and not-mounted both pass; a strict `toBeHidden`
      // on the two blocks would throw instead of asserting)
      await expect(tool.locator('[data-slot="code-block"]').filter({ visible: true })).toHaveCount(
        0
      )

      // WHEN: She opens it
      const card = await openTraceLine(tool)

      // THEN: Two small code blocks, Input then Output
      const blocks = card.locator('[data-slot="code-block"]')
      await expect(blocks).toHaveCount(2)
      await expect(card.locator('[data-slot="code-block-title"]')).toHaveText(['Input', 'Output'])
      for (const block of await blocks.all()) {
        await expect(block).toHaveAttribute('data-size', 'sm')
      }

      // AND: The input is what the agent asked, the output what it got back
      await expect(codeBlockTitled(card, 'Input')).toContainText('"table": "invoices"')
      const output = codeBlockTitled(card, 'Output')
      await expect(output).toContainText('F-2026-001')
      await expect(output).not.toContainText('F-2026-030')

      // AND: The output was cut, and its footer says so
      await expect(output.locator('[data-slot="code-block-footer"]')).toHaveText(
        'Showing the first 2,000 characters'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-037: should draw the output of a failed call as a destructive code block, and show only the input of a held call',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A bookkeeper that reads invoices, and creates them only once approved
      await startServerWithSchema(
        phaseBApp({
          agent: {
            tools: { tables: ['invoices'], actions: ['record.read', 'record.create'] },
            approval: { mode: 'selective', required: ['record.create'] },
          },
        })
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedToolCallResponse(
        'F-2026-099',
        [{ name: 'record.read', arguments: { table: 'invoices', id: '9999' } }],
        { once: true }
      )
      await ai.seedStreamResponse('F-2026-099', ['I could not find invoice F-2026-099.'])
      const chat = await openChat(page)

      // WHEN: The reader asks about an invoice that is not on file, and opens the failed call
      await ask(chat, 'Who is the client on invoice F-2026-099?')
      const failed = toolLineOf(chat)
      await expect(failed).toHaveAttribute('data-tool-state', 'failed')
      const failedCard = await openTraceLine(failed)

      // THEN: Its output is a destructive code block; its input is not
      await expect(codeBlockTitled(failedCard, 'Output')).toHaveAttribute(
        'data-variant',
        'destructive'
      )
      await expect(codeBlockTitled(failedCard, 'Input')).not.toHaveAttribute(
        'data-variant',
        'destructive'
      )
      await expect(codeBlockTitled(failedCard, 'Input')).toContainText('"id": "9999"')

      // WHEN: She asks for an invoice the agent must create, and opens the held call
      await ai.clearResponses()
      await ai.seedToolCallResponse(
        'Create invoice',
        [
          {
            name: 'record.create',
            arguments: {
              table: 'invoices',
              fields: { number: 'F-2026-043', client: 'Atelier Lumen', status: 'unpaid' },
            },
          },
        ],
        { once: true }
      )
      await ask(chat, 'Create invoice F-2026-043 for Atelier Lumen')
      const held = toolLineOf(chat)
      await expect(held).toHaveAttribute('data-tool-state', 'pending-approval')
      const heldCard = await openTraceLine(held)

      // THEN: Nothing has run, so the card shows the input alone
      await expect(heldCard.locator('[data-slot="code-block"]')).toHaveCount(1)
      await expect(heldCard.locator('[data-slot="code-block-title"]')).toHaveText('Input')
      await expect(heldCard).toContainText('"number": "F-2026-043"')
    }
  )

  test(
    "APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-038: should show in no tool card a field the reader may not read, though the agent's role reads it",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery, ai }) => {
      // GIVEN: A colleague on file whose salary only an admin may read, stored on
      // the row (control: an absence below is a refusal, not an empty column)
      await startServerWithSchema(staffDeskApp())
      await executeQuery(
        `INSERT INTO employees (name, salary) VALUES ('Margaux Lefèvre', ${CARD_SALARY})`
      )
      const stored = await executeQuery(
        "SELECT salary FROM employees WHERE name = 'Margaux Lefèvre'"
      )
      expect(Number(stored.rows[0]?.salary)).toBe(Number(CARD_SALARY))
      await createAuthenticatedMember(CLAIRE)
      await ai.seedToolCallResponse(
        'staff list',
        [{ name: 'record.list', arguments: { table: 'employees' } }],
        { once: true }
      )
      await ai.seedStreamResponse('employees', ['Margaux Lefèvre works here.'])
      const chat = await openChat(page)

      // WHEN: Claire, a member, asks the admin-role assistant for the staff list,
      // and opens the call
      const streamed = page.waitForResponse((response) =>
        isStreamPost(response.url(), response.request().method())
      )
      await ask(chat, 'Show me the staff list')
      const body = await (await streamed).text()
      const card = await openTraceLine(toolLineOf(chat))

      // THEN (control): the card shows the colleague, so the output is drawn
      await expect(codeBlockTitled(card, 'Output')).toContainText('Margaux Lefèvre')

      // AND: The salary is neither on the card nor anywhere on the stream
      await expect(card).not.toContainText(CARD_SALARY)
      expect(body).not.toContain(CARD_SALARY)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-039: should end each answer of an opted-in chat with a context meter reading the tokens the turn used',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A chat that opts in to the meter, and a provider that reports
      // 1,180 input and 62 output tokens for the answer
      await startServerWithSchema(phaseBApp({ chat: { showUsage: true } }))
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', ['Invoice F-2026-041 is still awaiting payment.'], {
        usage: { promptTokens: 1180, completionTokens: 62 },
      })
      const chat = await openChat(page)

      // WHEN: The reader asks, and the stream reports what the turn used
      const streamed = page.waitForResponse((response) =>
        isStreamPost(response.url(), response.request().method())
      )
      await ask(chat, QUESTION)
      const done = eventsOfType(parseChatStream(await (await streamed).text()), 'done')[0]
      const usage = done?.['usage'] as
        | {
            readonly inputTokens?: number
            readonly outputTokens?: number
            readonly totalTokens?: number
          }
        | undefined
      expect(usage, 'the stream must report the usage the meter reads').toEqual({
        inputTokens: 1180,
        outputTokens: 62,
        totalTokens: 1242,
      })

      // THEN: The answer ends with a meter reading the tokens the turn used,
      // with no percentage: the runtime does not know the model's window
      const meter = lastAnswer(chat).locator('[data-testid="chat-usage"]')
      await expect(meter).toHaveText('1,242 tokens')

      // AND: Hovering the meter splits the count into input and output
      await meter.hover()
      const split = page.locator('[data-slot="hover-card-content"]')
      await expect(split).toBeVisible()
      await expect(split).toContainText('1,180 input')
      await expect(split).toContainText('62 output')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-040: should draw a fence in an answer as a small Code Block titled by its language, with a copy button, a line part per source line and no inline style',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A bookkeeper whose answer holds a SQL fence and a fence naming no language
      await startServerWithSchema(phaseBApp())
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('query', [
        'Run this query in the ledger:\n\n',
        '```sql\n' + UNPAID_QUERY + '\n```\n\n',
        'It returns these two numbers:\n\n```\nF-2026-041\nF-2026-042\n```\n\nBoth are unpaid.',
      ])
      const chat = await openChat(page)

      // WHEN: The reader asks for the query, and the answer is done
      await ask(chat, 'Which query lists the unpaid invoices?')
      const answer = lastAnswer(chat)
      await expect(answer).not.toHaveAttribute('data-streaming', 'true')
      const bubble = bubbleOf(answer)

      // THEN: Each fence is a small, default Code Block figure
      const blocks = bubble.locator('figure[data-slot="code-block"]')
      await expect(blocks).toHaveCount(2)
      for (const block of await blocks.all()) {
        await expect(block).toHaveAttribute('data-size', 'sm')
        await expect(block).toHaveAttribute('data-variant', 'default')
      }

      // AND: The SQL block's header names the language as the fence wrote it,
      // then carries the copy button
      const sql = blocks.nth(0)
      const header = sql.locator('[data-slot="code-block-header"]')
      await expect(header.locator('[data-slot="code-block-title"]')).toHaveText('sql')
      await expect(header.locator('[data-slot="code-block-copy-button"]')).toHaveAccessibleName(
        'Copy'
      )

      // AND: Its code holds one line part per source line
      await expect(
        sql.locator('[data-slot="code-block-content"] [data-slot="code-block-line-content"]')
      ).toHaveText(UNPAID_QUERY.split('\n'))

      // AND: The fence naming no language has no title, and keeps its copy button
      const plain = blocks.nth(1)
      await expect(plain.locator('[data-slot="code-block-title"]')).toHaveCount(0)
      await expect(plain.locator('[data-slot="code-block-copy-button"]')).toHaveCount(1)
      await expect(plain.locator('[data-slot="code-block-line-content"]')).toHaveText([
        'F-2026-041',
        'F-2026-042',
      ])

      // AND: The paragraphs around the fences stay outside the blocks
      await expect(bubble.locator('p', { hasText: 'Run this query in the ledger:' })).toHaveCount(1)
      await expect(bubble.locator('p', { hasText: 'Both are unpaid.' })).toHaveCount(1)
      await expect(bubble.locator('[data-slot="code-block"] p')).toHaveCount(0)

      // AND: Nothing in either block carries an inline style
      await expect(
        bubble.locator('[data-slot="code-block"][style], [data-slot="code-block"] [style]')
      ).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-041: should highlight a fence in a known language on the server into token classes inside its line parts, its text unchanged',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A bookkeeper whose answer carries a TypeScript helper
      await startServerWithSchema(phaseBApp())
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('due date', [
        'Here is the helper:\n\n```ts\n' + DUE_DATE_HELPER + '\n```\n',
      ])
      const chat = await openChat(page)

      // WHEN: The reader asks for it, and the answer is done
      await ask(chat, 'How is the due date of an invoice computed?')
      const answer = lastAnswer(chat)
      await expect(answer).not.toHaveAttribute('data-streaming', 'true')
      const block = bubbleOf(answer).locator('[data-slot="code-block"]')
      await expect(block).toHaveCount(1)
      await expect(block.locator('[data-slot="code-block-title"]')).toHaveText('ts')

      // THEN: Its tokens are coloured by class, inside the line parts
      const tokens = block.locator('[data-slot="code-block-line-content"] span[class*="tok-"]')
      await expect(tokens.first()).toBeVisible()
      expect(await tokens.count()).toBeGreaterThanOrEqual(5)

      // AND: No token carries an inline colour: the colours come from the theme
      await expect(block.locator('[style]')).toHaveCount(0)

      // AND: The block's text is the helper exactly as written
      const text = await block
        .locator('[data-slot="code-block-code"]')
        .evaluate((code) => code.textContent ?? '')
      expect(text.trimEnd()).toBe(DUE_DATE_HELPER)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-042: should copy the code of a fence in an answer exactly as written, and confirm the copy',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, context, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A reader whose browser lets the page use the clipboard, and an
      // answer holding the SQL query
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema(phaseBApp())
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('query', [
        'Run this query in the ledger:\n\n```sql\n' + UNPAID_QUERY + '\n```\n',
      ])
      const chat = await openChat(page)
      await ask(chat, 'Which query lists the unpaid invoices?')
      const answer = lastAnswer(chat)
      await expect(answer).not.toHaveAttribute('data-streaming', 'true')
      const block = bubbleOf(answer).locator('[data-slot="code-block"]')
      const copy = block.locator('[data-slot="code-block-copy-button"]')
      await expect(copy).not.toHaveAttribute('data-copied', /.*/)

      // WHEN: She copies the block
      await copy.click()

      // THEN: The button confirms, and the status region announces it
      await expect(copy).toHaveAttribute('data-copied', /.*/)
      await expect(block.locator('[data-copy-status]')).toHaveText('Copied')

      // AND: The clipboard holds the query exactly as the answer wrote it:
      // no title, no fence markers, nothing of the sentence around it
      const clipboard = await page.evaluate(() => navigator.clipboard.readText())
      expect(clipboard.trimEnd()).toBe(UNPAID_QUERY)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-043: should frame a fence still being written with its lines so far and no copy button, never as a bare pre, and give it its copy button once closed',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: An answer whose fence opens in its first part and closes in its
      // second, two seconds later
      await startServerWithSchema(phaseBApp())
      await createAuthenticatedUser(CLAIRE)
      const [firstLine, ...restLines] = UNPAID_QUERY.split('\n')
      await ai.seedStreamResponse(
        'query',
        [
          'Run this query in the ledger:\n\n```sql\n' + firstLine + '\n',
          restLines.join('\n') + '\n```\n\nIt lists the two unpaid invoices.',
        ],
        { delayMs: 2000 }
      )
      const chat = await openChat(page)

      // AND: A watch on the transcript that counts every <pre> ever drawn
      // outside a Code Block, for the whole stream
      await chat.locator('[data-testid="chat-messages"]').evaluate((log) => {
        const state = window as { __barePre?: number }
        state.__barePre = 0
        const count = (node: Node): void => {
          if (!(node instanceof Element)) return
          const pres = node.matches('pre') ? [node] : Array.from(node.querySelectorAll('pre'))
          state.__barePre =
            (state.__barePre ?? 0) +
            pres.filter((pre) => pre.closest('[data-slot="code-block"]') === null).length
        }
        new MutationObserver((records) => {
          for (const record of records) record.addedNodes.forEach(count)
        }).observe(log, { childList: true, subtree: true })
      })

      // WHEN: The reader asks, and the first part arrives with the fence open
      await ask(chat, 'Which query lists the unpaid invoices?')
      const answer = lastAnswer(chat)
      const block = bubbleOf(answer).locator('[data-slot="code-block"]')
      await expect(block.locator('[data-slot="code-block-line-content"]')).toHaveText([
        firstLine ?? '',
      ])

      // THEN: While the answer still streams, the open fence is framed, titled,
      // small, and has no copy button
      await expect(answer).toHaveAttribute('data-streaming', 'true')
      await expect(block).toHaveAttribute('data-size', 'sm')
      await expect(block.locator('[data-slot="code-block-title"]')).toHaveText('sql')
      await expect(block.locator('[data-slot="code-block-copy-button"]')).toHaveCount(0)

      // WHEN: The second part closes the fence and the answer ends
      await expect(answer).not.toHaveAttribute('data-streaming', 'true')

      // THEN: The same block holds every line and gains its copy button
      await expect(block).toHaveCount(1)
      await expect(block.locator('[data-slot="code-block-line-content"]')).toHaveText(
        UNPAID_QUERY.split('\n')
      )
      await expect(block.locator('[data-slot="code-block-copy-button"]')).toHaveCount(1)

      // AND: At no point of the stream was a bare <pre> drawn
      expect(await page.evaluate(() => (window as { __barePre?: number }).__barePre)).toBe(0)
    }
  )

  test(
    "APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-044: should keep a fence in the reader's own message as text exactly as typed, with no Code Block",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A bookkeeper whose answer corrects a query with a fence of its own
      await startServerWithSchema(phaseBApp())
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('fail', [
        'The status is quoted:\n\n```sql\n' + UNPAID_QUERY + '\n```\n',
      ])
      const chat = await openChat(page)

      // WHEN: The reader pastes her own query between fences and sends it
      const typed = 'Why does this fail?\n```sql\nSELECT * FROM invoices WHERE status = unpaid\n```'
      await ask(chat, typed)
      const answer = lastAnswer(chat)
      await expect(answer).not.toHaveAttribute('data-streaming', 'true')

      // THEN (control): The answer's fence is a Code Block, so an absence below
      // is the reader's turn being left alone, not the frame missing everywhere
      await expect(bubbleOf(answer).locator('[data-slot="code-block"]')).toHaveCount(1)

      // AND: The reader's turn is her text exactly as typed, backticks included
      const asked = chat.locator('[data-testid="message-0"] [data-slot="bubble-content"]')
      expect(await asked.evaluate((node) => node.textContent ?? '')).toBe(typed)
      await expect(asked.locator('[data-slot="code-block"]')).toHaveCount(0)
      await expect(asked.locator('pre')).toHaveCount(0)
    }
  )
})

// ============================================================================
// Answer prose on Typeset: the chat preset of shadcn/ui's Typeset sets the
// rendered blocks of an answer. Ratios are read against the bubble's own text
// size, so they hold whatever size the theme gives the bubble.
// ============================================================================

/** Two paragraphs, a list between them, as a bookkeeper's answer arrives. */
const UNPAID_SUMMARY = [
  'Two invoices are still unpaid this month.\n\n',
  'Both were sent on the first of the month and fall due on the thirtieth.\n\n',
  '- F-2026-041, Atelier Verdier, 1,240.00 EUR\n- F-2026-042, Atelier Lumen, 860.00 EUR\n\n',
  'A reminder goes out on the twenty-fifth.',
]

/** What a block of an answer reads as, in pixels, from the browser's own layout. */
interface BlockMetrics {
  readonly fontSize: number
  readonly lineHeight: number
  readonly top: number
  readonly bottom: number
}

/** Reads a block's computed text size, line height and box edges. */
const readBlock = (block: Locator): Promise<BlockMetrics> =>
  block.evaluate((node) => {
    const style = getComputedStyle(node)
    const box = node.getBoundingClientRect()
    return {
      fontSize: parseFloat(style.fontSize),
      lineHeight: parseFloat(style.lineHeight),
      top: box.top,
      bottom: box.bottom,
    }
  })

/** The computed text size of an element, in pixels. */
const fontSizeOf = (element: Locator): Promise<number> =>
  element.evaluate((node) => parseFloat(getComputedStyle(node).fontSize))

/** Line height over text size: the leading, as a ratio. */
const leadingOf = (element: Locator): Promise<number> =>
  element.evaluate((node) => {
    const style = getComputedStyle(node)
    return parseFloat(style.lineHeight) / parseFloat(style.fontSize)
  })

/**
 * The paragraphs of an answer sit in one Typeset container in the chat preset,
 * at the bubble's text size, a 1.6 leading, and 1em apart.
 */
const expectChatTypesetParagraphs = async (bubble: Locator, first: string, second: string) => {
  const firstParagraph = bubble.locator('p', { hasText: first })
  const secondParagraph = bubble.locator('p', { hasText: second })
  await expect(firstParagraph).toHaveCount(1)
  await expect(secondParagraph).toHaveCount(1)

  // The element that holds the rendered blocks is the Typeset container
  const container = firstParagraph.locator('xpath=..')
  await expect(container).toHaveClass(/(^|\s)typeset(\s|$)/)
  await expect(container).toHaveClass(/(^|\s)typeset-chat(\s|$)/)
  await expect(secondParagraph.locator('xpath=..')).toHaveClass(/(^|\s)typeset-chat(\s|$)/)

  // Its paragraphs read at the bubble's own text size
  const bubbleSize = await fontSizeOf(bubble)
  const upper = await readBlock(firstParagraph)
  const lower = await readBlock(secondParagraph)
  expect(upper.fontSize).toBeCloseTo(bubbleSize, 1)
  expect(lower.fontSize).toBeCloseTo(bubbleSize, 1)

  // At the chat leading of 1.6
  expect(upper.lineHeight / upper.fontSize).toBeCloseTo(1.6, 2)

  // And one line of their own size apart: 1em between the two paragraphs
  expect(lower.top - upper.bottom).toBeCloseTo(lower.fontSize, 0)
}

/** The colour a theme token resolves to, read off a probe element. */
const resolvedColour = (page: Page, token: string): Promise<string> =>
  page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${name})`
    document.body.append(probe)
    const colour = getComputedStyle(probe).color
    probe.remove()
    return colour
  }, token)

/** The styles a Code Block frame owns, part by part, as the browser computed them. */
const readFrameStyles = (block: Locator): Promise<Readonly<Record<string, string>>> =>
  block.evaluate((figure) => {
    const owned = [
      'fontSize',
      'lineHeight',
      'fontFamily',
      'fontWeight',
      'backgroundColor',
      'borderTopLeftRadius',
      'borderTopWidth',
      'paddingTop',
      'paddingRight',
      'paddingBottom',
      'paddingLeft',
      'marginBottom',
    ] as const
    const parts: readonly [string, Element | null][] = [
      ['frame', figure],
      ['header', figure.querySelector('[data-slot="code-block-header"]')],
      ['title', figure.querySelector('[data-slot="code-block-title"]')],
      ['content', figure.querySelector('[data-slot="code-block-content"]')],
      ['pre', figure.querySelector('pre')],
      ['code', figure.querySelector('pre code')],
      ['line', figure.querySelector('[data-slot="code-block-line"]')],
      ['line-content', figure.querySelector('[data-slot="code-block-line-content"]')],
    ]
    const read: Record<string, string> = {}
    for (const [part, node] of parts) {
      if (node === null) {
        read[part] = 'missing'
        continue
      }
      const style = getComputedStyle(node)
      for (const property of owned) {
        // The figure's own margins are the flow's, and its line height is the
        // one it inherits from where it is placed: neither is the frame's own
        if (part === 'frame' && (property === 'marginBottom' || property === 'lineHeight')) continue
        read[`${part}.${property}`] = style[property]
      }
    }
    return read
  })

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-AI-AI-CHAT: ai-chat, answer prose on Typeset', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-045: should set the rendered blocks of an answer in one Typeset container in the chat preset, its paragraphs at the bubble text size, a 1.6 leading and 1em apart, on a wide screen and a phone alike, and leave the reader turn untypeset',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A bookkeeper whose answer is two paragraphs, then a list, then a third
      await startServerWithSchema(phaseBApp())
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('unpaid', UNPAID_SUMMARY)
      const chat = await openChat(page)

      // WHEN: The reader asks, on a wide screen, and the answer is done
      await ask(chat, 'Which invoices are still unpaid this month?')
      const answer = lastAnswer(chat)
      await expect(answer).not.toHaveAttribute('data-streaming', 'true')
      const bubble = bubbleOf(answer)

      // THEN: Its paragraphs sit in one Typeset container in the chat preset,
      // at the bubble's text size, a 1.6 leading and 1em apart
      await expectChatTypesetParagraphs(
        bubble,
        'Two invoices are still unpaid this month.',
        'Both were sent on the first of the month'
      )

      // AND: Every rendered block of the answer is a child of that one container
      const container = bubble.locator('p', { hasText: 'Two invoices' }).locator('xpath=..')
      await expect(container.locator(':scope > p')).toHaveCount(3)
      await expect(container.locator(':scope > ul')).toHaveCount(1)
      await expect(bubble.locator('.typeset')).toHaveCount(1)

      // WHEN: The same transcript is read on a phone
      await page.setViewportSize({ width: 390, height: 844 })

      // THEN: The answer keeps the bubble's text size, where Typeset alone
      // would set an article an eighth larger on a narrow screen
      await expectChatTypesetParagraphs(
        bubble,
        'Two invoices are still unpaid this month.',
        'Both were sent on the first of the month'
      )

      // AND: The reader's own turn is not typeset: her text is not rendered
      // blocks, so it keeps the bubble's own leading, the one the answer
      // bubble carries around its Typeset container
      const asked = bubbleOf(
        chat
          .locator('[data-testid="chat-messages"] [data-slot="message"][data-message-role="user"]')
          .last()
      )
      await expect(asked).toHaveText('Which invoices are still unpaid this month?')
      await expect(asked).not.toHaveClass(/(^|\s)typeset(\s|$)/)
      await expect(asked.locator('.typeset')).toHaveCount(0)
      expect(await leadingOf(asked)).toBeCloseTo(await leadingOf(bubble), 3)
      expect(await leadingOf(asked)).not.toBeCloseTo(1.6, 2)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-046: should indent a list in an answer the Typeset way, its items half a line apart and its markers in the muted colour',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: A bookkeeper whose answer lists the two unpaid invoices
      await startServerWithSchema(phaseBApp())
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('unpaid', UNPAID_SUMMARY)
      const chat = await openChat(page)

      // WHEN: The reader asks, and the answer is done
      await ask(chat, 'Which invoices are still unpaid this month?')
      const answer = lastAnswer(chat)
      await expect(answer).not.toHaveAttribute('data-streaming', 'true')
      const bubble = bubbleOf(answer)
      const list = bubble.locator('ul')
      await expect(list).toHaveCount(1)
      const items = list.locator(':scope > li')
      await expect(items).toHaveText([
        'F-2026-041, Atelier Verdier, 1,240.00 EUR',
        'F-2026-042, Atelier Lumen, 860.00 EUR',
      ])
      const size = await fontSizeOf(list)

      // THEN: The list is indented 1.5em and each item another 0.4em
      const indents = await list.evaluate((node) => ({
        list: parseFloat(getComputedStyle(node).paddingInlineStart),
        item: parseFloat(getComputedStyle(node.querySelector('li') as Element).paddingInlineStart),
      }))
      expect(indents.list).toBeCloseTo(size * 1.5, 0)
      expect(indents.item).toBeCloseTo(size * 0.4, 0)

      // AND: It stands 1em below the paragraph before it, its items half a line apart
      const before = await readBlock(
        bubble.locator('p', { hasText: 'Both were sent on the first of the month' })
      )
      const listBox = await readBlock(list)
      expect(listBox.top - before.bottom).toBeCloseTo(size, 0)
      const first = await readBlock(items.nth(0))
      const second = await readBlock(items.nth(1))
      expect(second.top - first.bottom).toBeCloseTo(size * 0.5, 0)

      // AND: Its bullets are drawn in the muted colour, not the text colour
      const markers = await items.evaluateAll((nodes) =>
        nodes.map((node) => ({
          marker: getComputedStyle(node, '::marker').color,
          text: getComputedStyle(node).color,
        }))
      )
      const muted = await resolvedColour(page, '--color-muted-foreground')
      for (const item of markers) {
        expect(item.marker).toBe(muted)
        expect(item.marker).not.toBe(item.text)
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-047: should keep a Code Block in an answer on its own frame inside the Typeset flow, one line of space above it and drawn exactly as a tool card draws one',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery, ai }) => {
      // GIVEN: A bookkeeper whose agent lists the invoices with a tool, then
      // answers with a SQL fence between two paragraphs
      await startServerWithSchema(
        phaseBApp({ agent: { tools: { tables: ['invoices'], actions: ['record.list'] } } })
      )
      await createAuthenticatedUser(CLAIRE)
      await executeQuery(
        "INSERT INTO invoices (number, client, status) VALUES ('F-2026-041', 'Atelier Verdier', 'unpaid'), ('F-2026-042', 'Atelier Lumen', 'unpaid')"
      )
      await ai.seedToolCallResponse(
        'unpaid invoices',
        [{ name: 'record.list', arguments: { table: 'invoices', limit: 10 } }],
        { once: true }
      )
      await ai.seedStreamResponse('both of them', [
        'Run this query in the ledger to see them again:\n\n',
        '```sql\n' + UNPAID_QUERY + '\n```\n\n',
        'Both fall due on the thirtieth.',
      ])
      const chat = await openChat(page)

      // WHEN: The reader asks, the agent lists them, and the answer is done
      await ask(chat, 'List the unpaid invoices, both of them')
      const answer = lastAnswer(chat)
      const tool = toolLineOf(chat)
      await expect(tool).toHaveAttribute('data-tool-state', 'done')
      await expect(answer).not.toHaveAttribute('data-streaming', 'true')
      const bubble = bubbleOf(answer)
      const block = bubble.locator('figure[data-slot="code-block"]')
      await expect(block).toHaveCount(1)
      await expect(block.locator('[data-slot="code-block-line-content"]')).toHaveText(
        UNPAID_QUERY.split('\n')
      )

      // THEN: The block is a block of the answer's Typeset flow
      const container = block.locator('xpath=..')
      await expect(container).toHaveClass(/(^|\s)typeset-chat(\s|$)/)

      // AND: It stands one line of the answer's text below the paragraph before it
      const size = await fontSizeOf(container)
      const before = await readBlock(
        bubble.locator('p', { hasText: 'Run this query in the ledger' })
      )
      const frame = await readBlock(block)
      expect(frame.top - before.bottom).toBeCloseTo(size, 0)

      // AND: Typeset leaves the frame to its own styles: every part of it is
      // drawn exactly as the same small frame is drawn in the tool card,
      // which sits outside any Typeset container
      const card = await openTraceLine(tool)
      const reference = codeBlockTitled(card, 'Input')
      await expect(reference).toHaveAttribute('data-size', 'sm')
      await expect(reference).toHaveAttribute('data-variant', 'default')
      await expect(card.locator('.typeset')).toHaveCount(0)
      expect(await readFrameStyles(block)).toEqual(await readFrameStyles(reference))
    }
  )
})

// ============================================================================
// @regression: a bookkeeper's visit to the assistant, then a second visit.
// One boot; every @spec criterion above is a test.step.
// ============================================================================

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-AI-AI-CHAT: ai-chat regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-REGRESSION: a bookkeeper asks about an invoice, attaches a file, reads the reply, and comes back to find the earlier conversation closed off',
    { tag: ['@regression', '@domain:design-system'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      context,
      createAuthenticatedMember,
      signIn,
      executeQuery,
      request,
      ai,
    }) => {
      // GIVEN: The assistant page with every option, a plain page, and a violet primary
      await startServerWithSchema(
        bookkeeperApp(
          [
            chatPage('assistant', '/assistant', {
              chatHeight: 320,
              showHistory: true,
              allowAttachments: true,
              voiceInput: true,
            }),
            chatPage('quick', '/quick'),
          ],
          { colors: { primary: '#7c3aed' } }
        ),
        { env: ai.getSpeechEnv() }
      )
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('F-2026-041', [REPLY])
      await ai.seedStreamResponse('F-2026-042', [FOLLOW_UP_REPLY])
      await ai.seedStreamResponse('unpaid', ['Two invoices are unpaid: F-2026-041 and F-2026-042.'])

      const chat = page.locator('[data-component="ai-chat"]')
      const transcript = chat.locator('[data-testid="chat-messages"]')
      const input = chat.locator('[data-testid="chat-input"]')
      const separator = transcript.locator('[data-slot="marker"][data-variant="separator"]')
      const bubbleText =
        '[data-slot="message-content"] [data-slot="bubble"] > [data-slot="bubble-content"]'

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-009: the served and mounted composer is an input-group', async () => {
        const release = await holdPageScripts(page)
        await page.goto('/assistant')
        await expectInputGroupComposer(chat)
        await release()
        const historyRead = page.waitForResponse(
          (incoming) =>
            incoming.request().method() === 'GET' &&
            new URL(incoming.url()).pathname === '/api/ai/conversations'
        )
        await openChat(page)
        await historyRead
        await expectInputGroupComposer(chat)
        const send = chat.locator('[data-testid="chat-send"]')
        await expectTokenBound(send, 'background-color', ['--color-primary', '--primary'])
        await expect(send).toBeDisabled()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-008: a first visit replays nothing and draws no separator', async () => {
        await expect(transcript.locator('[data-slot="message"]')).toHaveCount(0)
        await expect(separator).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-010: Shift+Enter starts a new line and Enter sends', async () => {
        await input.click()
        await page.keyboard.type('Please list the unpaid invoices')
        await page.keyboard.press('Shift+Enter')
        await page.keyboard.type('for Menuiserie Dubois.')
        await expect(input).toHaveValue('Please list the unpaid invoices\nfor Menuiserie Dubois.')
        const sent = page.waitForRequest((outgoing) =>
          isChatPost(outgoing.url(), outgoing.method())
        )
        await page.keyboard.press('Enter')
        const body = (await sent).postDataJSON() as { readonly message?: string }
        expect(body.message).toBe('Please list the unpaid invoices\nfor Menuiserie Dubois.')
        await expect(transcript.locator('[data-testid="message-1"]')).toHaveText(
          'Two invoices are unpaid: F-2026-041 and F-2026-042.'
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-002: every turn is a message whose bubble holds the text', async () => {
        await expect(transcript.locator('[data-testid="message-0"]')).toHaveAttribute(
          'data-align',
          'end'
        )
        await expect(transcript.locator('[data-testid="message-1"]')).toHaveAttribute(
          'data-align',
          'start'
        )
        await expect(transcript.locator(`[data-testid="message-1"] ${bubbleText}`)).toHaveText(
          'Two invoices are unpaid: F-2026-041 and F-2026-042.'
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-003: the reader turn sits at the end, the answer at the start', async () => {
        const asked = await gapsToTranscriptEdges(
          transcript,
          transcript.locator('[data-testid="message-0"]')
        )
        const answered = await gapsToTranscriptEdges(
          transcript,
          transcript.locator('[data-testid="message-1"]')
        )
        expect(asked.right).toBeLessThan(asked.left)
        expect(answered.left).toBeLessThan(answered.right)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-004: the reader bubble is primary, the answer muted', async () => {
        const askedBubble = transcript.locator(
          '[data-testid="message-0"] [data-slot="bubble-content"]'
        )
        const answeredBubble = transcript.locator(
          '[data-testid="message-1"] [data-slot="bubble-content"]'
        )
        await expectTokenValue(askedBubble, ['--color-primary', '--primary'], '#7c3aed')
        await expectTokenBound(askedBubble, 'background-color', ['--color-primary', '--primary'])
        await expectTokenBound(answeredBubble, 'background-color', ['--color-muted', '--muted'])
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-011: Attach picks files as removable chips', async () => {
        for (const file of [INVOICE_PDF, DELIVERY_NOTE_PDF]) {
          const chooser = page.waitForEvent('filechooser')
          await chat.locator('[data-testid="chat-attach"]').click()
          await (await chooser).setFiles(file)
        }
        const chips = chat.locator(
          'form[data-ai-chat-form] [data-slot="input-group-addon"][data-align="block-start"] [data-slot="attachment"]'
        )
        await expect(chips).toHaveCount(2)
        await chat
          .getByRole('button', { name: `Remove ${DELIVERY_NOTE_PDF.name}`, exact: true })
          .click()
        await expect(chips).toHaveCount(1)
        await expect(chips.locator('[data-slot="attachment-description"]')).toContainText(NOT_SENT)
      })

      const held = await holdRequests(page, '**/api/ai/chat/stream', { method: 'POST' })
      const sentWithFile = page.waitForRequest((outgoing) =>
        isChatPost(outgoing.url(), outgoing.method())
      )

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-005: a live marker shows while the reply is held', async () => {
        await input.fill(QUESTION)
        await input.press('Enter')
        const indicator = transcript.locator('[data-testid="chat-loading"]')
        await expect(indicator).toHaveAttribute('data-slot', 'marker')
        await expect(indicator).toHaveAttribute('role', 'status')
        await expect(chat.locator('[data-testid="chat-send"]')).toBeDisabled()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-014: no part of the panel reads a --sv variable', async () => {
        await expect(transcript.locator('[data-testid="chat-loading"]')).toBeVisible()
        expect(await readLegacyVariableReaders(chat)).toEqual([])
        held.release()
        await expect(transcript.locator('[data-testid="message-3"]')).toHaveText(REPLY)
        await expect(transcript.locator('[data-testid="chat-loading"]')).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-012: the file rides on the turn, the request carries text only', async () => {
        const body = (await sentWithFile).postData() ?? ''
        expect((JSON.parse(body) as { readonly message?: string }).message).toBe(QUESTION)
        expect(body).not.toContain(INVOICE_PDF.name)
        await expect(chat.locator('form[data-ai-chat-form] [data-slot="attachment"]')).toHaveCount(
          0
        )
        const chip = transcript.locator('[data-testid="message-2"] [data-slot="attachment"]')
        await expect(chip).toHaveAttribute('data-state', 'idle')
        await expect(chip.locator('[data-slot="attachment-title"]')).toHaveText(INVOICE_PDF.name)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-001: the transcript is a scroller that scrolls inside the panel', async () => {
        await expectQuestionAnswered(page, chat, FOLLOW_UP, FOLLOW_UP_REPLY)
        await expectMessageScrollerFrame(transcript)
        await expect(transcript).toHaveCSS('overflow-y', 'auto')
        const geometry = await chat.evaluate((host) => {
          const frame = host.querySelector('[data-testid="chat-messages"]')
          const form = host.querySelector('form[data-ai-chat-form]')
          return {
            panelBottom: host.getBoundingClientRect().bottom,
            frameBottom: frame?.getBoundingClientRect().bottom ?? Number.NaN,
            formBottom: form?.getBoundingClientRect().bottom ?? Number.NaN,
            scrollHeight: frame?.scrollHeight ?? 0,
            clientHeight: frame?.clientHeight ?? 0,
          }
        })
        expect(geometry.scrollHeight).toBeGreaterThan(geometry.clientHeight)
        expect(geometry.frameBottom).toBeLessThanOrEqual(geometry.panelBottom)
        expect(geometry.formBottom).toBeLessThanOrEqual(geometry.panelBottom)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-006: a second visit closes the replayed turns with a separator', async () => {
        await openChat(page)
        await expect(separator).toHaveText(HISTORY_EN)
        const replayed = await readTranscriptSequence(transcript)
        expect(replayed.at(-1)).toBe('marker:separator')
        await expectQuestionAnswered(page, chat, FOLLOW_UP, FOLLOW_UP_REPLY)
        const sequence = await readTranscriptSequence(transcript)
        expect(sequence.slice(-3)).toEqual([
          'marker:separator',
          'message:user',
          'message:assistant',
        ])
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-007: the separator reads in French on the French page', async () => {
        await openChat(page, '/fr/assistant')
        await expect(separator).toHaveText(HISTORY_FR)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-030: the composer and the transcript read French on the French page', async () => {
        await expect(chat.locator('[data-testid="chat-send"]')).toHaveText('Envoyer')
        await expect(chat.locator('[data-testid="chat-attach"]')).toHaveAccessibleName(
          'Joindre un fichier'
        )
        await expect(chat.locator('[data-testid="chat-voice"]')).toHaveText('Parler')
        await expect(transcript).toHaveAccessibleName('Messages du chat')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-013: the plain chat draws no picker, no chip and no separator', async () => {
        await openChat(page, '/quick')
        await expect(chat.locator('form[data-ai-chat-form] [data-slot="input-group"]')).toHaveCount(
          1
        )
        await expect(chat.locator('[data-testid="chat-attach"]')).toHaveCount(0)
        await expect(chat.locator('input[type="file"]')).toHaveCount(0)
        await expect(chat.locator('[data-slot="attachment"]')).toHaveCount(0)
        await expect(separator).toHaveCount(0)
      })

      // GIVEN: The same bookkeeper, now with tools, an approval rule, its payment terms
      // and an upload bucket; the replies seeded above are cleared, and every stream seed
      // names its question, since the payment terms ride on every turn's prompt
      await ai.clearResponses()
      await startServerWithSchema(
        phaseBApp({
          buckets: [{ name: 'chat-uploads' }],
          agent: {
            tools: { tables: ['invoices'], actions: ['record.list', 'record.create'] },
            approval: { mode: 'selective', required: ['record.create'] },
            knowledge: {
              documents: [{ path: '/knowledge/payment-terms.md', label: 'Payment terms' }],
            },
          },
          chat: {
            id: 'bookkeeper-chat',
            attachments: { bucket: 'chat-uploads', accept: ['text/csv'], maxSizeMb: 1 },
            conversations: true,
          },
        }),
        {
          env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
          knowledgeFiles: [
            {
              path: 'payment-terms.md',
              content: 'Invoices are due 30 days after issue. A 40 EUR penalty applies after that.',
            },
          ],
        }
      )
      await signIn(CLAIRE)
      await executeQuery(
        "INSERT INTO invoices (number, client, status) VALUES ('F-2026-041', 'Atelier Lumen', 'unpaid')"
      )
      await openChat(page)

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-015: the reply streams in over the chat stream', async () => {
        await ai.seedStreamResponse(
          'F-2026-041',
          ['Invoice F-2026-041', ' is still', ' awaiting payment.'],
          {
            delayMs: 600,
          }
        )
        const sent = page.waitForRequest((outgoing) =>
          isStreamPost(outgoing.url(), outgoing.method())
        )
        await ask(chat, QUESTION)
        await sent
        await expect(bubbleOf(lastAnswer(chat))).toHaveText('Invoice F-2026-041')
        await expect(bubbleOf(lastAnswer(chat))).toHaveText(REPLY)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-016: Markdown renders, the sanitizer strips the rest', async () => {
        await ai.seedStreamResponse('overview', [
          '**One invoice** is open.<script>window.__pwned = true</script>',
        ])
        await ask(chat, 'Give me an overview')
        await expect(bubbleOf(lastAnswer(chat)).locator('strong')).toHaveText('One invoice')
        await expect(bubbleOf(lastAnswer(chat)).locator('script')).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-017: Stop keeps what arrived and marks the turn stopped', async () => {
        await ai.seedStreamResponse(
          'reminder',
          [
            'Dear Atelier Lumen,',
            ' invoice F-2026-041',
            ' is overdue.',
            ' Please pay it',
            ' this week.',
          ],
          { delayMs: 700 }
        )
        await ask(chat, 'Draft a reminder')
        await expect(bubbleOf(lastAnswer(chat))).toContainText('Dear Atelier Lumen,')
        await chat.locator('[data-testid="chat-stop"]').click()
        await expect(lastAnswer(chat).locator('[data-testid="chat-stopped"]')).toHaveText('Stopped')
        await expect(bubbleOf(lastAnswer(chat))).not.toContainText('this week.')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-018: a tool call is a line before the reply', async () => {
        await ai.seedToolCallResponse(
          'List the invoices',
          [{ name: 'record.list', arguments: { table: 'invoices' } }],
          { once: true }
        )
        await ai.seedStreamResponse('List the invoices', ['One invoice is on file: F-2026-041.'])
        await ask(chat, 'List the invoices')
        const tool = lastAnswer(chat).locator('[data-testid="chat-tool"]')
        await expect(tool).toHaveAttribute('data-tool-name', 'record.list')
        await expect(tool).toHaveAttribute('data-tool-state', 'done')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-032: the done tool line is a Trace line with no status', async () => {
        const tool = lastAnswer(chat).locator('[data-testid="chat-tool"]')
        await expect(tool).toHaveAttribute('data-slot', 'trace-line')
        await expect(tool.locator('[data-slot="trace-title"]')).toHaveText('record.list')
        await expect(tool.locator('[data-slot="trace-description"]')).toHaveCount(0)
        await expect(tool).not.toHaveAttribute('data-status', /.+/)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-019: reasoning is a collapsed line outside the bubble', async () => {
        await ai.seedStreamResponse('What is the penalty', [
          '<think>The terms set 40 EUR.</think>',
          'The penalty is 40 EUR.',
        ])
        await ask(chat, 'What is the penalty?')
        const reasoning = lastAnswer(chat).locator(
          '[data-testid="chat-reasoning"] [data-slot="trace-collapsible-trigger"]'
        )
        await expect(reasoning).toHaveAttribute('aria-expanded', 'false')
        await expect(bubbleOf(lastAnswer(chat))).toHaveText('The penalty is 40 EUR.')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-034: the reasoning is a collapsed Trace line that opens onto the reasoning', async () => {
        const reasoning = lastAnswer(chat).locator('[data-testid="chat-reasoning"]')
        await expect(reasoning.locator('[data-slot="trace-title"]')).toHaveText('Reasoning')
        const content = await openTraceLine(reasoning)
        await expect(content).toContainText('The terms set 40 EUR.')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-035: a held call is a pending Trace line, settled once approved', async () => {
        await ai.seedToolCallResponse(
          'Create invoice F-2026-048',
          [
            {
              name: 'record.create',
              arguments: {
                table: 'invoices',
                fields: { number: 'F-2026-048', client: 'Atelier Lumen' },
              },
            },
          ],
          { once: true }
        )
        await ai.seedStreamResponse('F-2026-048', ['Invoice F-2026-048 is created.'])
        await ask(chat, 'Create invoice F-2026-048')
        const held = lastAnswer(chat).locator('[data-testid="chat-tool"]')
        await expect(held).toHaveAttribute('data-status', 'pending')
        await expect(held.locator('[data-slot="trace-description"]')).toHaveText(
          'Waiting for your approval'
        )
        await held.locator('[data-testid="chat-approve"]').click()
        await expect(held).toHaveAttribute('data-tool-state', 'done')
        await expect(held).not.toHaveAttribute('data-status', /.+/)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-020: an approved call runs and the turn resumes', async () => {
        await ai.seedToolCallResponse(
          'Create invoice F-2026-043',
          [
            {
              name: 'record.create',
              arguments: {
                table: 'invoices',
                fields: { number: 'F-2026-043', client: 'Atelier Lumen' },
              },
            },
          ],
          { once: true }
        )
        await ai.seedStreamResponse('F-2026-043', ['Invoice F-2026-043 is created.'])
        await ask(chat, 'Create invoice F-2026-043')
        const tool = lastAnswer(chat).locator('[data-testid="chat-tool"]')
        await expect(tool).toHaveAttribute('data-tool-state', 'pending-approval')
        await tool.locator('[data-testid="chat-approve"]').click()
        await expect(tool).toHaveAttribute('data-tool-state', 'done')
        expect(
          (await executeQuery("SELECT id FROM invoices WHERE number = 'F-2026-043'")).rows
        ).toHaveLength(1)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-021: a denied call writes nothing', async () => {
        await ai.seedToolCallResponse(
          'Create invoice F-2026-044',
          [
            {
              name: 'record.create',
              arguments: {
                table: 'invoices',
                fields: { number: 'F-2026-044', client: 'Atelier Lumen' },
              },
            },
          ],
          { once: true }
        )
        await ai.seedStreamResponse('denied', ['Understood, I did not create it.'])
        await ask(chat, 'Create invoice F-2026-044')
        const tool = lastAnswer(chat).locator('[data-testid="chat-tool"]')
        await tool.locator('[data-testid="chat-deny"]').click()
        await expect(tool).toHaveAttribute('data-tool-state', 'denied')
        await expect(tool.locator('[data-slot="trace-title"]')).toHaveText('record.create')
        await expect(tool.locator('[data-slot="trace-description"]')).toHaveText('Denied')
        expect(
          (await executeQuery("SELECT id FROM invoices WHERE number = 'F-2026-044'")).rows
        ).toHaveLength(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-027: a call decided elsewhere settles closed in the window', async () => {
        await ai.seedToolCallResponse(
          'Create invoice F-2026-045',
          [
            {
              name: 'record.create',
              arguments: {
                table: 'invoices',
                fields: { number: 'F-2026-045', client: 'Atelier Lumen' },
              },
            },
          ],
          { once: true }
        )
        await ai.seedStreamResponse('F-2026-045', ['Invoice F-2026-045 is created.'])
        const paused = page.waitForResponse((incoming) =>
          isStreamPost(incoming.url(), incoming.request().method())
        )
        await ask(chat, 'Create invoice F-2026-045')
        const tool = lastAnswer(chat).locator('[data-testid="chat-tool"]')
        await expect(tool).toHaveAttribute('data-tool-state', 'pending-approval')
        const held = eventsOfType(parseChatStream(await (await paused).text()), 'tool_result')[0]
        const decided = await request.post(
          `/api/ai/chat/approvals/${String(held?.['approvalId'])}`,
          { data: { decision: 'approve' } }
        )
        await decided.text()
        await tool.locator('[data-testid="chat-deny"]').click()
        await expect(tool).toHaveAttribute('data-tool-state', 'closed')
        await expect(chat.locator('[data-testid="chat-error"]')).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-028: a decision that fails on the way is retried as a decision', async () => {
        await ai.seedToolCallResponse(
          'Create invoice F-2026-046',
          [
            {
              name: 'record.create',
              arguments: {
                table: 'invoices',
                fields: { number: 'F-2026-046', client: 'Atelier Lumen' },
              },
            },
          ],
          { once: true }
        )
        await ai.seedStreamResponse('F-2026-046', ['Invoice F-2026-046 is created.'])
        await ask(chat, 'Create invoice F-2026-046')
        const tool = lastAnswer(chat).locator('[data-testid="chat-tool"]')
        await expect(tool).toHaveAttribute('data-tool-state', 'pending-approval')
        const decisions = /\/api\/ai\/chat\/approvals\/[^/]+$/
        await page.route(decisions, (route) =>
          route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
        )
        await tool.locator('[data-testid="chat-approve"]').click()
        const banner = chat.locator('[data-testid="chat-error"]')
        await expect(banner).toBeVisible()
        await expect(tool.locator('[data-testid="chat-approve"]')).toBeEnabled()
        await page.unroute(decisions)
        const retried = page.waitForRequest((outgoing) =>
          decisions.test(new URL(outgoing.url()).pathname)
        )
        await banner.getByRole('button', { name: 'Retry', exact: true }).click()
        expect(JSON.parse((await retried).postData() ?? '{}')).toEqual({ decision: 'approve' })
        await expect(tool).toHaveAttribute('data-tool-state', 'done')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-029: a failed conversation list says so, retries, and closes on Escape', async () => {
        const lists = /\/api\/ai\/conversations(\?.*)?$/
        await page.route(lists, (route) =>
          route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
        )
        const trigger = chat.locator('[data-testid="chat-conversations-trigger"]')
        await trigger.click()
        await expect(
          chat.getByText('Conversations could not be loaded.', { exact: true })
        ).toBeVisible()
        await page.unroute(lists)
        await chat.getByRole('button', { name: 'Retry', exact: true }).click()
        const newConversation = chat.locator('[data-testid="chat-new-conversation"]')
        await expect(newConversation).toBeVisible()
        await newConversation.focus()
        await page.keyboard.press('Escape')
        await expect(newConversation).toHaveCount(0)
        await expect(trigger).toBeFocused()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-022: the picked rates upload and ride with the question', async () => {
        await ai.seedStreamResponse('price list', ['The price list matches.'])
        const chooser = page.waitForEvent('filechooser')
        await chat.locator('[data-testid="chat-attach"]').click()
        await (
          await chooser
        ).setFiles({
          name: 'rates-2026.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from('service,day_rate_eur\nWorkshop,1200\n'),
        })
        const chip = chat.locator('form[data-ai-chat-form] [data-slot="attachment"]')
        await expect(chip).toHaveAttribute('data-state', 'done')
        const sent = page.waitForRequest((outgoing) =>
          isStreamPost(outgoing.url(), outgoing.method())
        )
        await ask(chat, 'Does this price list match?')
        expect((await sent).postData() ?? '').toContain('"type":"file"')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-023: a refused file is an error chip and is not sent', async () => {
        const chooser = page.waitForEvent('filechooser')
        await chat.locator('[data-testid="chat-attach"]').click()
        await (
          await chooser
        ).setFiles({
          name: 'logo.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        })
        await expect(
          chat.locator('form[data-ai-chat-form] [data-slot="attachment"]')
        ).toHaveAttribute('data-state', 'error')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-024: the cited terms are drawn as a source', async () => {
        await ai.seedEmbedding('due', [0.9, 0.1, 0.1])
        await ai.seedStreamResponse('When are invoices due', [
          'Invoices are due 30 days after issue [1].',
        ])
        await ask(chat, 'When are invoices due?')
        await expect(lastAnswer(chat).locator('[data-testid="chat-citation"]')).toHaveText('1')
        await expect(
          lastAnswer(chat).locator('[data-testid="chat-sources"] [data-slot="attachment-title"]')
        ).toHaveText('Payment terms')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-025: regenerating pages between two answers', async () => {
        await ai.seedStreamResponse('3 workshop days', ['Three days come to 3,600 EUR.'])
        await ask(chat, 'Quote for 3 workshop days?')
        await expect(bubbleOf(lastAnswer(chat))).toHaveText('Three days come to 3,600 EUR.')
        await ai.clearResponses()
        await ai.seedStreamResponse('3 workshop days', ['Budget 3,600 EUR for three days.'])
        await lastAnswer(chat).locator('[data-testid="chat-regenerate"]').click()
        await expect(bubbleOf(lastAnswer(chat))).toHaveText('Budget 3,600 EUR for three days.')
        await expect(lastAnswer(chat).locator('[data-testid="chat-branch"]')).toContainText('2 / 2')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-026: a number in a link title leaves the link whole', async () => {
        await ai.seedEmbedding('penalty', [0.9, 0.1, 0.1])
        await ai.seedStreamResponse('penalty', [
          'A 40 EUR penalty applies [1]. ',
          'See the [payment terms](https://example.com/terms "Clause [1]").',
        ])
        await ask(chat, 'What is the late penalty?')
        const terms = lastAnswer(chat).getByRole('link', { name: 'payment terms' })
        await expect(terms).toHaveAttribute('title', 'Clause [1]')
        await expect(terms).toHaveAttribute('rel', 'noopener noreferrer')
        await expect(lastAnswer(chat).locator('[data-testid="chat-citation"]')).toHaveCount(1)
      })

      // ── Story 2: a tool line while the call runs, against the bank's slow API
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-031 + APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-033: a running line says so and shimmers until the bank answers', async () => {
          await ai.clearResponses()
          const bank = await startSlowBank()
          try {
            const [app, boot] = slowBankBoot(bank)
            await startServerWithSchema(app, { ...boot, freshDatabase: true })
            await createAuthenticatedUser(CLAIRE)
            const registry = await openChat(page)
            await ai.seedToolCallResponse('transfer', CHECK_TRANSFER_CALL, { once: true })
            await ai.seedStreamResponse('scheduled', ['The transfer for F-2026-042 is scheduled.'])
            await ask(registry, 'Is the transfer for F-2026-042 scheduled?')
            const line = registry.locator(
              '[data-testid="chat-messages"] [data-message-role="assistant"] [data-testid="chat-tool"]'
            )
            await expect(line).toHaveAttribute('data-status', 'running')
            await expect(line.locator('[data-slot="trace-description"]')).toHaveText('Running…')
            expect(await titleAnimation(line)).not.toBe('none')
            await expect(line).toHaveAttribute('data-tool-state', 'done')
            await expect(line.locator('[data-slot="trace-description"]')).toHaveCount(0)
            expect(await titleAnimation(line)).toBe('none')
          } finally {
            await bank.close()
          }
        })
      }

      // ── Story 3: the bookkeeper's tool cards, and code in its answers
      {
        await ai.clearResponses()
        await startServerWithSchema(
          phaseBApp({
            agent: {
              tools: {
                tables: ['invoices'],
                actions: ['record.list', 'record.read', 'record.create'],
              },
              approval: { mode: 'selective', required: ['record.create'] },
            },
            chat: { showUsage: true },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedUser(CLAIRE)
        await executeQuery(LONG_LEDGER)
        const chat = await openChat(page)

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-036: the tool line opens onto its input and a cut output', async () => {
          await ai.seedToolCallResponse(
            'unpaid invoices',
            [{ name: 'record.list', arguments: { table: 'invoices', limit: 50 } }],
            { once: true }
          )
          await ai.seedStreamResponse('thirty', ['Thirty invoices are unpaid.'])
          await ask(chat, 'List the unpaid invoices, all thirty')
          const card = await openTraceLine(toolLineOf(chat))
          await expect(card.locator('[data-slot="code-block-title"]')).toHaveText([
            'Input',
            'Output',
          ])
          const output = codeBlockTitled(card, 'Output')
          await expect(output).toHaveAttribute('data-size', 'sm')
          await expect(output.locator('[data-slot="code-block-footer"]')).toHaveText(
            'Showing the first 2,000 characters'
          )
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-037: a failed call draws a destructive output', async () => {
          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'F-2026-099',
            [{ name: 'record.read', arguments: { table: 'invoices', id: '9999' } }],
            { once: true }
          )
          await ai.seedStreamResponse('F-2026-099', ['I could not find invoice F-2026-099.'])
          await ask(chat, 'Who is the client on invoice F-2026-099?')
          const failed = toolLineOf(chat)
          await expect(failed).toHaveAttribute('data-status', 'error')
          await expect(failed.locator('[data-slot="trace-description"]')).toHaveText('Failed')
          const card = await openTraceLine(failed)
          await expect(codeBlockTitled(card, 'Output')).toHaveAttribute(
            'data-variant',
            'destructive'
          )
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-037: a held call shows its input only', async () => {
          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'Create invoice',
            [
              {
                name: 'record.create',
                arguments: {
                  table: 'invoices',
                  fields: { number: 'F-2026-043', client: 'Atelier Lumen', status: 'unpaid' },
                },
              },
            ],
            { once: true }
          )
          await ai.seedStreamResponse('F-2026-043', ['Invoice F-2026-043 is created.'], {
            usage: { promptTokens: 1180, completionTokens: 62 },
          })
          await ask(chat, 'Create invoice F-2026-043 for Atelier Lumen')
          const held = toolLineOf(chat)
          await expect(held).toHaveAttribute('data-tool-state', 'pending-approval')
          const card = await openTraceLine(held)
          await expect(card.locator('[data-slot="code-block-title"]')).toHaveText('Input')
          await held.locator('[data-testid="chat-approve"]').click()
          await expect(held).toHaveAttribute('data-tool-state', 'done')
          await expect(held).not.toHaveAttribute('data-status', /.+/)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-039: the answer ends with the tokens the turn used', async () => {
          await expect(lastAnswer(chat).locator('[data-testid="chat-usage"]')).toHaveText(
            /^[\d,]+ tokens$/
          )
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-043: a fence still being written is framed with no copy button', async () => {
          await ai.clearResponses()
          await ai.seedStreamResponse(
            'query',
            [
              'Run this query in the ledger:\n\n```sql\nSELECT number, client\n',
              "FROM invoices\nWHERE status = 'unpaid';\n```\n\nIt lists the two unpaid invoices.",
            ],
            { delayMs: 2000 }
          )
          await ask(chat, 'Which query lists the unpaid invoices?')
          const answer = lastAnswer(chat)
          const block = bubbleOf(answer).locator('[data-slot="code-block"]')
          await expect(block.locator('[data-slot="code-block-line-content"]')).toHaveText([
            'SELECT number, client',
          ])
          await expect(answer).toHaveAttribute('data-streaming', 'true')
          await expect(block.locator('[data-slot="code-block-copy-button"]')).toHaveCount(0)
          await expect(answer).not.toHaveAttribute('data-streaming', 'true')
          await expect(block.locator('[data-slot="code-block-copy-button"]')).toHaveCount(1)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-040: the fence is a small Code Block titled by its language', async () => {
          const block = bubbleOf(lastAnswer(chat)).locator('figure[data-slot="code-block"]')
          await expect(block).toHaveAttribute('data-size', 'sm')
          await expect(block.locator('[data-slot="code-block-title"]')).toHaveText('sql')
          await expect(block.locator('[data-slot="code-block-line-content"]')).toHaveText(
            UNPAID_QUERY.split('\n')
          )
          await expect(block.locator('[style]')).toHaveCount(0)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-041: its tokens are coloured by class', async () => {
          const block = bubbleOf(lastAnswer(chat)).locator('[data-slot="code-block"]')
          await expect(
            block.locator('[data-slot="code-block-line-content"] span[class*="tok-"]').first()
          ).toBeVisible()
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-042: the copy button copies the query as written', async () => {
          await context.grantPermissions(['clipboard-read', 'clipboard-write'])
          const block = bubbleOf(lastAnswer(chat)).locator('[data-slot="code-block"]')
          const copy = block.locator('[data-slot="code-block-copy-button"]')
          await copy.click()
          await expect(copy).toHaveAttribute('data-copied', /.*/)
          const clipboard = await page.evaluate(() => navigator.clipboard.readText())
          expect(clipboard.trimEnd()).toBe(UNPAID_QUERY)
        })

        await test.step("APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-044: the reader's own fence stays as typed", async () => {
          await ai.clearResponses()
          await ai.seedStreamResponse('fail', [
            'The status is quoted:\n\n```sql\n' + UNPAID_QUERY + '\n```\n',
          ])
          const typed =
            'Why does this fail?\n```sql\nSELECT * FROM invoices WHERE status = unpaid\n```'
          await ask(chat, typed)
          await expect(lastAnswer(chat)).not.toHaveAttribute('data-streaming', 'true')
          const asked = chat
            .locator(
              '[data-testid="chat-messages"] [data-slot="message"][data-message-role="user"]'
            )
            .last()
            .locator('[data-slot="bubble-content"]')
          expect(await asked.evaluate((node) => node.textContent ?? '')).toBe(typed)
          await expect(asked.locator('[data-slot="code-block"]')).toHaveCount(0)
        })
      }

      // ── Story 4: the staff assistant keeps the salaries off the card
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-038: a salary the member may not read is on no card', async () => {
          await startServerWithSchema(staffDeskApp(), { freshDatabase: true })
          await executeQuery(
            `INSERT INTO employees (name, salary) VALUES ('Margaux Lefèvre', ${CARD_SALARY})`
          )
          await createAuthenticatedMember(CLAIRE)
          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'staff list',
            [{ name: 'record.list', arguments: { table: 'employees' } }],
            { once: true }
          )
          await ai.seedStreamResponse('employees', ['Margaux Lefèvre works here.'])
          const chat = await openChat(page)
          await ask(chat, 'Show me the staff list')
          const card = await openTraceLine(toolLineOf(chat))
          await expect(codeBlockTitled(card, 'Output')).toContainText('Margaux Lefèvre')
          await expect(card).not.toContainText(CARD_SALARY)
        })
      }

      // ── Story 5: an answer is set as a chat message, with Typeset
      {
        const chat =
          await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-REGRESSION-2: a bookkeeper reads an answer set as a chat message, its list and its query in their own frame', async () => {
            await startServerWithSchema(
              phaseBApp({ agent: { tools: { tables: ['invoices'], actions: ['record.list'] } } }),
              { freshDatabase: true }
            )
            await createAuthenticatedUser(CLAIRE)
            await executeQuery(
              "INSERT INTO invoices (number, client, status) VALUES ('F-2026-041', 'Atelier Verdier', 'unpaid'), ('F-2026-042', 'Atelier Lumen', 'unpaid')"
            )
            await ai.clearResponses()
            await ai.seedStreamResponse('this month', UNPAID_SUMMARY)
            return openChat(page)
          })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-045: the answer is one Typeset container in the chat preset', async () => {
          await ask(chat, 'Which invoices are still unpaid this month?')
          const answer = lastAnswer(chat)
          await expect(answer).not.toHaveAttribute('data-streaming', 'true')
          await expectChatTypesetParagraphs(
            bubbleOf(answer),
            'Two invoices are still unpaid this month.',
            'Both were sent on the first of the month'
          )
          const asked = bubbleOf(
            chat
              .locator(
                '[data-testid="chat-messages"] [data-slot="message"][data-message-role="user"]'
              )
              .last()
          )
          await expect(asked.locator('.typeset')).toHaveCount(0)
          expect(await leadingOf(asked)).toBeCloseTo(await leadingOf(bubbleOf(answer)), 3)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-046: the list is indented the Typeset way with muted markers', async () => {
          const list = bubbleOf(lastAnswer(chat)).locator('ul')
          const size = await fontSizeOf(list)
          const indent = await list.evaluate((node) =>
            parseFloat(getComputedStyle(node).paddingInlineStart)
          )
          expect(indent).toBeCloseTo(size * 1.5, 0)
          const marker = await list
            .locator(':scope > li')
            .first()
            .evaluate((node) => getComputedStyle(node, '::marker').color)
          expect(marker).toBe(await resolvedColour(page, '--color-muted-foreground'))
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-047: the query keeps its own frame, drawn as the tool card draws one', async () => {
          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'unpaid invoices',
            [{ name: 'record.list', arguments: { table: 'invoices', limit: 10 } }],
            { once: true }
          )
          await ai.seedStreamResponse('both of them', [
            'Run this query in the ledger to see them again:\n\n',
            '```sql\n' + UNPAID_QUERY + '\n```\n\n',
            'Both fall due on the thirtieth.',
          ])
          await ask(chat, 'List the unpaid invoices, both of them')
          const tool = toolLineOf(chat)
          await expect(tool).toHaveAttribute('data-tool-state', 'done')
          await expect(lastAnswer(chat)).not.toHaveAttribute('data-streaming', 'true')
          const block = bubbleOf(lastAnswer(chat)).locator('figure[data-slot="code-block"]')
          await expect(block.locator('xpath=..')).toHaveClass(/(^|\s)typeset-chat(\s|$)/)
          const card = await openTraceLine(tool)
          expect(await readFrameStyles(block)).toEqual(
            await readFrameStyles(codeBlockTitled(card, 'Input'))
          )
        })
      }
    }
  )
})
